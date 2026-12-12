"""Synthetic stdio test using the official Python MCP client."""
import asyncio
import json
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.shared.exceptions import McpError


async def exercise():
    node, cli, grant, port = sys.argv[1:]
    params = StdioServerParameters(
        command=node, args=[cli, "mcp", "--session", grant, "--port", port], env={}
    )
    async with stdio_client(params) as pipes, ClientSession(*pipes) as client:
        info = await client.initialize()
        assert info.serverInfo.name == "envshield"
        assert info.protocolVersion == "2025-11-25"
        await client.send_ping()
        listing = await client.list_tools()
        assert [t.name for t in listing.tools] == [
            "session_status", "list_references", "check_reference", "check_permission", "list_orders"
        ]
        assert all(t.outputSchema["type"] == "object" for t in listing.tools)
        status = await client.call_tool("session_status", {})
        assert status.structuredContent["remaining"]["session"] == 1
        orders = await client.call_tool("list_orders", {"limit": 1})
        assert orders.structuredContent == {"orders": [{"id": 1, "status": "paid"}]}
        assert json.loads(orders.content[0].text) == orders.structuredContent
        denied = await client.call_tool("list_orders", {"limit": 1})
        assert denied.isError and denied.content[0].text == "session_quota"
        assert denied.structuredContent is None
        print("revoke", flush=True)
        assert sys.stdin.readline().strip() == "ok"
        try:
            await client.list_tools()
        except McpError as error:
            assert error.error.code == -32001
        else:
            raise AssertionError("discovery succeeded after revocation")
        revoked = await client.call_tool("list_orders", {"limit": 1})
        assert revoked.isError and revoked.content[0].text == "session_revoked"


if __name__ == "__main__":
    asyncio.run(exercise())
