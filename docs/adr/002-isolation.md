# ADR 002 · Verify a constrained guest offline

**Status.** Accepted for the numeric workload. Native container support is experimental.

A coding agent that controls the broker's OS account can impersonate its administrator. Portable application code cannot make two arbitrary processes under that account mutually distrustful. The verified workload therefore uses an import-free WebAssembly module. A fresh child owns each computation, receives the module bytes and numeric inputs, and returns one integer. The host holds the task bearer and owns every operation.

A native container offers a broader programming interface. The optional launcher supplies only a framed pipe, drops privileges and disables external networking. A separate VM or OS account remains necessary for host-native editors. Neither the container profile nor third-party editor isolation was verified on the delivery host.
