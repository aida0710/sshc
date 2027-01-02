---
title: Port forwarding
description: Manage saved or temporary Local forwarding, Remote forwarding and Dynamic SOCKS.
---

# Port forwarding

![Local forwarding settings](/images/port-forwarding.png)

Use a port on another machine through the SSH connection. Choose the kind by what you want to do.

| Goal | Kind | On screen |
| --- | --- | --- |
| Use a database or web app on the host from an app on the client | [Local forwarding](#local-forwarding) | **Local tunnel** |
| Use a development server on the client from the host | [Remote forwarding](#remote-forwarding) | **Remote tunnel** |
| Send an app's traffic through the host without fixing one destination | [Dynamic SOCKS](#dynamic-socks) | **SOCKS proxy** |

## Local forwarding

Listen on a local address and port, then connect from the SSH host to a destination host and port.

```mermaid
flowchart TD
  app["App"] -- "127.0.0.1:8080" --> engine["sshc engine"]
  engine -- SSH --> host["SSH host"]
  host -- "127.0.0.1:80" --> service["Destination"]
```

The destination may be any host visible from the SSH server. `127.0.0.1` is the clearest example for a service on that same server.

## Remote forwarding

Listen on `127.0.0.1` on the SSH server, then connect to a destination reachable from the machine running the sshc engine. This can make a local development server available to processes on the SSH server.

```mermaid
flowchart TD
  app["App on the server"] -- "127.0.0.1:9080" --> host["SSH server"]
  host -- SSH --> engine["sshc engine"]
  engine -- "127.0.0.1:3000" --> service["Destination"]
```

Select **Remote tunnel** in the connection's forwarding settings, or add a temporary forward from a connected Terminal. To use it with `sshc ssh <host>`, save an SSH Config directive:

```sshconfig
RemoteForward 9080 127.0.0.1:3000
```

The server must allow remote forwarding, for example with `AllowTcpForwarding remote` or `yes`. A server denial is reported without ending the Terminal session. SSH does not include a reason in its negative reply, so check whether the port is already in use there, and `AllowTcpForwarding` and `PermitListen` of its sshd.

- The bind request always uses `127.0.0.1`, even when the config asks for a different address.
- Connections whose reported origin is not loopback are rejected.
- Whether the server honors the requested bind address is controlled by the server.

The destination is resolved from the engine, which may be different from the device displaying the browser. For a remote session, it is resolved from the remote sshc engine.

Stopping closes the listener and active tunnels. Saved forwards reopen on the next SSH connection; temporary forwards need to be added again after reconnection. Destination-free remote SOCKS and automatic port allocation with port `0` are not supported.

If the server does not answer a listener start or cancellation request within 30 seconds, sshc closes that SSH connection. SSH cannot cancel an unanswered global request individually. Reconnect and check the server's forwarding configuration before trying again.

## Dynamic SOCKS

Open a local SOCKS5 endpoint. Each client request supplies its own destination, so Dynamic settings have no fixed destination field.

```mermaid
flowchart TD
  client["SOCKS client"] -- "127.0.0.1:1080" --> engine["sshc engine"]
  engine -- SSH --> host["SSH host"]
  host --> target["Destination"]
```

Saved forwards live under **Port forwarding** in a connection's Advanced tab. A connected terminal can also start and stop temporary forwards on its existing SSH transport.

A connection cannot keep two forwards that listen on the same port, because the second one could not start when you connect.

A forward that overlaps one inherited from a group's settings or `Host *` can still be saved. The table then shows which group or heading it comes from, with the file and line. Only one of them can start when you connect, so change the port of one.

When a saved forward cannot be opened, the terminal and the forwarding list show the reason, and the connection stays open. Fix the cause, such as a port that is already in use, then choose **Start again** in the terminal's **…** menu → **Port forwarding**. You do not need to reconnect.

Listeners are loopback-only, but are not a strong isolation boundary from other local processes or users. Keep authentication enabled on destination services.
