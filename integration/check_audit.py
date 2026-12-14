"""Cross-check disposable EnvShield records using only the Python standard library.

This program never takes a store, key or session as input. It checks the public
CLI's persisted output without importing the broker's verification functions.
"""
import hashlib
import hmac
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def encoded(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()


def audit_key(master):
    # HKDF-SHA256 with empty salt. Only one 32-byte block is needed.
    prk = hmac.digest(bytes(32), master, "sha256")
    return hmac.digest(prk, b"EnvShield v1 audit\x01", "sha256")


class AuditFormat(unittest.TestCase):
    def test_synthetic_history(self):
        with tempfile.TemporaryDirectory(prefix="envshield-review-") as tmp:
            root = Path(tmp)
            home = root / "state"
            log = root / "local.checkpoints.jsonl"
            point = root / "point.json"
            session = root / "grant.session"
            env = {"HOME": tmp, "TMPDIR": tmp, "ENVSHIELD_HOME": str(home)}
            node = shutil.which("node")
            self.assertIsNotNone(node)

            def run(*args):
                result = subprocess.run(
                    [node, ROOT / "bin/envshield.mjs", *args],
                    cwd=tmp, env=env, check=True, timeout=15, capture_output=True,
                )
                return json.loads(result.stdout)

            run("init")
            run("init-checkpoint-log", log)
            env["ENVSHIELD_CHECKPOINT_LOG"] = str(log)
            run("demo-setup")
            grant = run("grant", "--out", session, "--ops", "orders.list", "--cap", "1")
            run("revoke", grant["session"])
            run("lockdown")
            run("checkpoint", point)
            self.assertTrue(run("export-checkpoint") == json.loads(point.read_bytes()))

            master = (root / "state.keys" / "master.key").read_bytes()
            self.assertEqual(len(master), 32)
            key = audit_key(master)
            bearer = json.loads(session.read_bytes())["bearer"].encode()

            def check_tag(tag, message):
                expected = hmac.digest(key, message, "sha256").hex()
                self.assertTrue(hmac.compare_digest(tag, expected), "MAC mismatch")

            database = home / "state.db"
            db = sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)
            try:
                db.execute("PRAGMA trusted_schema=OFF")
                store, proof, tail = db.execute("SELECT uuid,proof,tail FROM integrity").fetchone()
                check_tag(proof, encoded(["EnvShield store key v2", store]))
                signatures = [""]
                events = []
                for seq, data, tag in db.execute("SELECT id,data,signature FROM events ORDER BY id"):
                    self.assertEqual(seq, len(signatures))
                    check_tag(tag, (signatures[-1] + data).encode())
                    signatures.append(tag)
                    event = json.loads(data)
                    self.assertEqual(event["id"], seq)
                    events.append(event)
                head = len(events)
                self.assertEqual([e["kind"] for e in events], [
                    "secret.added", "policy.approved", "session.started",
                    "session.revoked", "access.locked",
                ])
                check_tag(tail, encoded(["tail/2", head, signatures[-1]]))
                project, rev, policy, tag = db.execute(
                    "SELECT id,revision,policy,policy_tag FROM projects"
                ).fetchone()
                check_tag(tag, encoded(["policy/2", project, rev, policy]))
                self.assertEqual(events[1]["digest"], hashlib.sha256(policy.encode()).hexdigest())
                digest, revoked = db.execute("SELECT digest,revoked FROM sessions").fetchone()
                self.assertTrue(hmac.compare_digest(digest, hashlib.sha256(bearer).hexdigest()))
                self.assertEqual(revoked, 1)
                self.assertEqual(db.execute("SELECT lockdown FROM settings").fetchone(), (1,))
            finally:
                db.close()

            previous = ""
            published = []
            self.assertTrue(log.read_bytes().endswith(b"\n"))
            for line in log.read_bytes().splitlines():
                item = json.loads(line)
                n = item["event"]
                self.assertEqual(item["version"], 1)
                self.assertEqual(item["store"], store)
                self.assertEqual(item["signature"], signatures[n])
                self.assertEqual(item["previous"], previous)
                check_tag(item["tag"], encoded(["checkpoint-log/1", store, n, signatures[n], previous]))
                previous = item["tag"]
                published.append(n)
            self.assertEqual(published, [0, 2, 3, 4, 5])
            checkpoint = json.loads(point.read_bytes())
            self.assertEqual(checkpoint["version"], 1)
            self.assertEqual(checkpoint["store"], store)
            self.assertEqual(checkpoint["event"], head)
            self.assertEqual(checkpoint["signature"], signatures[-1])
            check_tag(checkpoint["tag"], encoded(["checkpoint-v1", store, head, signatures[-1]]))
            receipt = root / "paper.receipt"
            subprocess.run(
                [node, ROOT / "bin/envshield.mjs", "checkpoint-receipt", "--out", receipt],
                cwd=tmp, env=env, check=True, timeout=15, capture_output=True,
            )
            code = receipt.read_text().strip().split("-")
            self.assertEqual(code[:2], ["ES1", str(head)])
            self.assertTrue(hmac.compare_digest("".join(code[2:]), checkpoint["tag"]))
            self.assertEqual(run("check-receipt", "--input", receipt)["throughEvent"], head)
            for file in [database, log, point]:
                data = file.read_bytes()
                self.assertFalse(master in data or bearer in data, "raw credential in fixture output")
            print("Verified store binding, policy, 5 events, audit head, 5 log records and signed checkpoint.")


if __name__ == "__main__":
    unittest.main()
