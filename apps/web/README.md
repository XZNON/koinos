# @koinos/web

The web process. In this slice it holds the operator CLI only; the Fastify server and routes arrive with S0c.

## Operator CLI (`koinos`, 12 §4)

`pnpm --filter @koinos/web koinos <command>` in development (reads `.env`); `koinos <command>` in the `web` image.

| Command                                     | Does                                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrate`                                   | Applies pending migrations under the advisory lock; prints the applied list                                                                   |
| `create-workspace --name <n>`               | Creates a standalone workspace (DN-2) and its `system` principal "Koinos"; prints the workspace ID                                            |
| `invite-admin --workspace <id> --email <e>` | Prints `<KOINOS_PUBLIC_URL>/invite#<token>`, valid 7 days. The invitation makes its accepter a workspace admin. Only the token hash is stored |

Links and IDs go to stdout only, never to a logger (12 §4). The link is shown once; run the command again for a new one. Exit code is non-zero on any failure. Needs `DATABASE_URL`, and `KOINOS_PUBLIC_URL` for `invite-admin`.
