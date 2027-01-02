---
title: Per-connection VPN
description: Route chosen SSH connections through a VPN of their own without touching the host default route or DNS.
---

# Per-connection VPN

Reach a host inside a VPN, such as an office network, without switching the VPN of the whole machine.

Route a chosen SSH connection through a VPN that belongs to that connection alone. The host default route, DNS and VPN client stay as they are. **The host can stay on one VPN while sshc reaches a host that only exists inside another.**

A VPN profile holds only what it takes to reach the VPN: its settings and secrets. It has no target. Like a password, a profile is attached to connections in Connections, and each connection reaches its own `HostName` and `Port` through it. One profile can serve many connections.

This needs Docker 20.10 or later on the machine (the container is started with `docker run --pull never`). When Docker is missing or not running, sshc says so and refuses rather than falling back.

This page calls the machine that shows the screen the client. While a [remote session](./remote-session) is chosen, VPN runs on the remote session's machine, so "the client" on this page then means that machine.

## What happens

```mermaid
flowchart TD
  engine["sshc engine"]
  relay["Relay in the VPN container"]
  tunnel["Tunnel in the VPN container"]
  engine -- "docker exec<br/>per connection" --> relay
  relay --> tunnel
  tunnel -- "VPN over Docker's<br/>ordinary uplink" --> server["VPN server"]
  server --> host["Target"]
```

The SSH handshake, authentication, host-key checks and ssh-agent all run in the engine on the host. The container is told where to open a TCP connection and nothing else: no SSH private key and no vault key reach it.

```mermaid
sequenceDiagram
  participant E as sshc engine
  participant C as VPN container
  participant H as Target
  E->>C: Target address and port
  C->>H: TCP inside the tunnel
  E->>H: SSH handshake and login<br/>(the container only relays)
```

For every connection the engine starts the container's relay with `docker exec` and uses its standard input and output as the connection. No socket is shared between the host and the container, so the design is meant to work the same on Linux and on Docker Desktop for macOS and Windows. So far it has been verified only on Linux.

The container adds a route and a packet filter only for the targets connections actually use; it never pulls in the network behind the VPN.

Traffic to a target is fail closed. The container rejects packets to the target that would leave through anything but the tunnel, so while the tunnel is down nothing reaches the target over Docker's ordinary uplink.

## What "does not touch the host" covers

The host default route, DNS, NetworkManager and an already-connected VPN are left alone. Neither `--privileged` nor `--network host` is used. The device and capabilities the container gets depend on the backend.

| Backend | Device | Capabilities |
|---|---|---|
| WireGuard | `/dev/net/tun` | Drops everything but `CAP_NET_ADMIN`, `CAP_NET_RAW` and `CAP_DAC_OVERRIDE` |
| OpenVPN | `/dev/net/tun` | Drops everything but `CAP_NET_ADMIN`, `CAP_NET_RAW` and `CAP_DAC_OVERRIDE` |
| OpenConnect | `/dev/net/tun` | Docker's defaults plus `CAP_NET_ADMIN` |
| L2TP/IPsec | `/dev/ppp` | Docker's defaults plus `CAP_NET_ADMIN` |
| IKEv2/IPsec | None (uses the kernel's XFRM interface) | Docker's defaults plus `CAP_NET_ADMIN` |
| Tailscale | `/dev/net/tun` | Drops everything but `CAP_NET_ADMIN`, `CAP_NET_RAW` and `CAP_DAC_OVERRIDE` |

L2TP/IPsec, OpenConnect and IKEv2/IPsec keep Docker's defaults because the capabilities they need have not been verified yet.

It is not unrelated to the host:

- It uses Docker's bridge and the kernel's tunnel support.
- Anyone who can drive Docker generally holds strong host privileges.

What is isolated is the VPN's routes, DNS and connection state, and the application traffic sent into it.

## Creating a profile

Create one from the VPN screen or with `sshc vpn add <name>`.

Names follow these rules:

- Spaces and non-ASCII letters are allowed, up to 48 characters.
- Leading or trailing spaces, `/`, `\` and control characters such as line breaks are not allowed.
- On the command line, quote a name that contains spaces, as in `sshc vpn up "Lab VPN"`.

| Field | Meaning |
|---|---|
| Type | WireGuard, L2TP/IPsec, OpenConnect (Cisco AnyConnect, ocserv, GlobalProtect, FortiGate, Ivanti Connect Secure and more), OpenVPN, IKEv2/IPsec, or Tailscale |
| DNS inside the VPN | Only for connections whose `HostName` is a name. Up to three IPv4 addresses. WireGuard takes them from `DNS` in its configuration file. Tailscale starts from `100.100.100.100` |
| VPN server | A hostname or address for L2TP/IPsec, OpenConnect and IKEv2/IPsec. WireGuard reads it from `Endpoint`, and OpenVPN from `remote`, in the configuration file. Tailscale has none |
| Secrets | The whole configuration file for WireGuard; the VPN password and IPsec pre-shared key for L2TP/IPsec; the VPN password for OpenConnect; the configuration file (.ovpn) and, when it asks for one, the VPN password for OpenVPN; the VPN password or the IPsec pre-shared key for IKEv2/IPsec; an auth key or an OAuth client secret for Tailscale |

### Storing and showing secrets

Secrets are encrypted and kept in the vault.

- Opening **Edit** on the VPN screen takes the stored secrets out of the vault and fills them into their fields. Passwords and similar fields stay masked until **Show** is pressed.
- Nothing is taken out while the vault is locked.
- No other screen or API response, such as the list, a save or the logs, carries a secret.

### Creating and editing

Creating and editing are separate operations. Creating a profile whose name is already taken is refused and changes nothing. Changes made with Edit on the VPN screen are saved from the bar at the bottom of the screen (the same bar as [saving settings](/en/reference/settings#saving-settings)).

| To change | Use |
|---|---|
| Its settings | **Edit** on the VPN screen or `sshc vpn edit <name>` |
| Only its name | Rename |

If the vault still holds a secret under the same name, creating replaces it with the secret you entered instead of inheriting it.

Secrets behave differently on the screen and on the command line when editing.

| Operation | When it opens | A secret left empty |
|---|---|---|
| **Edit** on the VPN screen | Opens with the stored secrets in their fields. If they could not be taken out, for example because the vault is locked, the fields are empty | Keeps its stored value |
| `sshc vpn edit` | Never shows a stored secret. Every prompt starts from the saved value, and `-` clears an optional setting | Keeps its stored value, so settings can be changed without entering the secrets again |

Changing the type drops the old type's secrets and asks for the new type's. Settings and secrets are saved in one write; one is never changed without the other.

A route that is already open picks up the change at the next connection: if the settings or the secrets changed, its container is rebuilt then. Rebuilding cuts the connections that went through the old container. As the user did not disconnect the route, the Terminal reconnects them on its own.

A value that cannot be accepted is reported with the field and the reason (missing, wrongly written, over a limit and so on), both on the screen and by `sshc vpn add`.

### L2TP/IPsec

Set IKE and ESP proposals only when an older device rejects the defaults. The defaults include the combinations common on L2TP/IPsec devices: AES with SHA-256 or SHA-1, and for IKE the MODP 3072, 2048, and 1024-bit DH groups.

### OpenConnect

Choose the product the VPN server runs. Leave Cisco AnyConnect if unsure.

| Product | Protocol |
|---|---|
| Cisco AnyConnect / Secure Client, ocserv | `anyconnect` |
| Palo Alto Networks GlobalProtect | `gp` |
| Fortinet FortiGate | `fortinet` |
| Ivanti Connect Secure (Pulse Secure) | `pulse` |
| Juniper Network Connect | `nc` |
| F5 BIG-IP | `f5` |
| Array Networks | `array` |

Sign-in through a browser (SAML and other single sign-on) is not supported. Servers that accept a user name and password, optionally with a one-time password or approval on a phone, work.

A device with a self-signed certificate needs its fingerprint, either `sha256:` (the certificate's own SHA-256, in hex) or `pin-sha256:` (the public key pin, in base64). Without one the certificate is verified normally and the route is refused if it does not verify.

OpenConnect routes and DNS handed out by the device are not installed: only the routes to the targets your connections use are.

### The second factor (Duo Mobile and friends)

When the device asks one more question after the password, set the second factor.

| Choice | What is sent | When |
|---|---|---|
| None | Nothing | A device that asks once |
| Wait for approval on the phone | Nothing, or the word you give | Duo Mobile approval |
| Generate a code from a stored seed | A fresh six-digit code | A device where a TOTP seed can be enrolled |

Duo devices come in two shapes.

- Some **push the notification as soon as the password is accepted** and hold the response until you approve.
- Others **ask one more question** that takes a word such as `push`.

For the first, leave the word blank. Only the second needs it.

Either way the route is given two minutes, which is what noticing a notification, unlocking the phone and approving it takes.

```mermaid
sequenceDiagram
  participant C as VPN container
  participant V as VPN server
  participant P as Phone
  C->>V: User name and password
  V->>P: Approval notification
  Note over C: Waits up to 2 minutes
  P->>V: Approve
  V->>C: Connected
```

While it waits:

| Where | What it shows |
|---|---|
| The VPN screen | Waiting for approval on the phone |
| The `sshc vpn` list | `starting: waiting for approval on the phone` |
| A route started by connecting to a host (the terminal, or `sshc ssh <alias>` on the command line) | An `[sshc]` line saying so, whatever the connection log setting |

The TOTP seed is kept in the vault and the code is generated just before it is handed to the container. Neither the seed nor the code appears in `docker logs` or on screen.

A setup that requires a browser-based SAML login, such as Duo's Universal Prompt, is not supported. There is no browser in the container and the engine does not stand in for you.

### WireGuard configuration files

WireGuard is set up by editing its configuration file (the wg-quick form, with `[Interface]` and `[Peer]`) directly. Several `[Peer]` sections, `AllowedIPs`, `PresharedKey`, `PersistentKeepalive`, `MTU`, `Endpoint` and the rest can all be written.

- On the VPN screen, paste the file or load it with **Choose a file**.
- `sshc vpn add` asks for its path.

The file holds `PrivateKey` and `PresharedKey`, so the whole file, exactly as written, is encrypted and kept in the vault as a secret, the same as an OpenVPN configuration file.

Only the `Endpoint` servers and `DNS` are also kept as settings that are not secret, because they are needed while the vault is locked: the servers are shown in the list, and `DNS` decides whether a connection whose `HostName` is a name can use the route.

- Opening **Edit** on the VPN screen shows the stored file as it is, keys included.
- `sshc vpn edit` asks for the path of a new file. A blank answer keeps the stored one.

This is how each item is used. sshc does not run wg-quick; WireGuard is given only what `wg setconf` reads.

| Item | Use |
|---|---|
| `PrivateKey`, `ListenPort`, `FwMark` | Given to WireGuard |
| `PublicKey`, `PresharedKey`, `Endpoint`, `AllowedIPs` | Given to WireGuard |
| `PersistentKeepalive` | Given to WireGuard. A `[Peer]` with an `Endpoint` and no keepalive gets 25 seconds. Values over 120 seconds are refused |
| `Address` | The tunnel's address. At least one IPv4 address is needed; IPv6 addresses are not used |
| `DNS` | The DNS servers inside the VPN. Up to three IPv4 addresses, each inside some `[Peer]`'s `AllowedIPs`. IPv6 addresses and search domains are not used |
| `MTU` | The tunnel's MTU (576 to 65535) |
| `Table` | Only `off` is accepted; any other value changes routes |
| `SaveConfig` | Only `false` is accepted; `true` is decided by sshc |
| `PreUp`, `PostUp`, `PreDown`, `PostDown` | Refused, because they run commands |

An item that cannot be used, or one written in a wrong form, is reported on the screen and by `sshc vpn add` with its line and name.

`AllowedIPs` is how WireGuard chooses the `[Peer]` a packet goes to.

- sshc installs no routes for it: as with the other types, only the targets your connections use get a route.
- A target outside the `AllowedIPs` of every `[Peer]` is refused with that reason, because WireGuard would not send its packets anywhere.
- Writing `AllowedIPs = 0.0.0.0/0` does not change the container's default route.

Profiles created up to v0.40.0 with a server, a peer public key and a tunnel address can no longer be used. Create them again from a configuration file.

### OpenVPN configuration files

OpenVPN uses the client configuration file (.ovpn) that a provider or an organization hands out. On the VPN screen, paste the file or load it with **Choose a file**; `sshc vpn add` asks for its path.

A configuration file usually carries certificates and keys, so its contents are kept in the vault as a secret. The VPN servers shown in the list are read from its `remote` lines.

A configuration file can be used when it:

- has `client` (or `tls-client`) and at least one `remote`
- embeds its certificates and keys, as in `<ca>`…`</ca>`, `<cert>`, `<key>`, `<tls-auth>` and `<tls-crypt>`
- uses a `tun` tunnel (`dev tap` is not supported)
- keeps every line within 254 bytes and the whole file within 64 KiB

A username and password are optional. Enter them when the file has `auth-user-pass`, and leave them blank when a certificate alone authenticates.

The password reaches OpenVPN through a file in memory (tmpfs) inside the container, never through a command-line argument or an environment variable, and `--auth-nocache` keeps OpenVPN from holding on to it after use.

#### Directives that are refused

For safety, a configuration file with any of the following directives cannot be saved. The screen and `sshc vpn add` name the line and the directive; remove that line and load the file again.

| Kind | Directives | Why |
|---|---|---|
| Runs a command or loads a program | `up`, `down`, `route-up`, `route-pre-down`, `ipchange`, `tls-verify`, `client-connect`, `client-disconnect`, `client-crresponse`, `learn-address`, `auth-user-pass-verify`, `tls-crypt-v2-verify`, `iproute`, `plugin`, `engine`, `pkcs11-providers`, `providers`, `script-security`, `dns-updown` | Anything could run inside the container and undo the rule that only the target's traffic goes into the tunnel |
| Changes routes or DNS | `route`, `route-ipv6`, `redirect-gateway`, `redirect-private`, `client-nat`, `dns` | sshc adds a route for each target itself |
| Decided by sshc | `dev` and `dev-type` other than `tun`, `dev-node`, `lladdr`, `mktun`, `rmtun`, `daemon`, `log`, `log-append`, `syslog`, `status`, `writepid`, `tmp-dir`, `chroot`, `cd`, `user`, `group`, `setcon`, `askpass`, and every directive starting with `management` | sshc decides the tunnel interface, where the log goes and how OpenVPN runs |
| Names a file | `ca`, `cert`, `key`, `tls-auth`, `tls-crypt`, `pkcs12`, `auth-user-pass` and the like with a file name, and `config`, `capath`, `tls-export-cert`, `replay-persist`, `genkey` | The file is not in the container. Embedding its contents, as in `<ca>`…`</ca>`, works |
| For a VPN server | `mode`, `server`, `server-ipv6`, `server-bridge`, `tls-server` | sshc only connects as a client |

A directive missing from the table is still refused unless sshc has checked it as a client setting (`remote`, `proto`, `cipher`, `verb` and the like). Directives added by newer OpenVPN releases cannot be used until they are checked.

For these the screen names only the line, not the directive: the file holds secrets, so words sshc has not checked are not shown.

Directives such as `block-outside-dns`, `register-dns` and `ip-win32`, which configuration files made for Windows may contain, do not exist in the OpenVPN inside the container (Linux), so they are skipped when connecting.

`setenv` may set only `CLIENT_CERT`, `FORWARD_COMPATIBLE` and `PUSH_PEER_INFO`, which OpenVPN and its servers read, and names starting with `UV_` or `IV_`. Other variables could change how the script sshc has OpenVPN run behaves. A directive behind `setenv opt` is checked as if it were written on its own.

Both the accepted and the refused directives were checked against the OpenVPN 2.6 manual.

#### What sshc decides

Whatever the file says, sshc uses its own values for these:

- the tunnel interface is `tun0`
- routes, the default route and DNS handed out by the server (`redirect-gateway`, `route`, `dhcp-option` and so on) are not taken
- the interface gets its address as a `/32`, and only the targets your connections use get a route
- a failed authentication is not retried
- the log level is `verb 3`

Neither `dhcp-option DNS` in the file nor DNS handed out by the server is used. When a connection's `HostName` is a name, give the profile its DNS servers inside the VPN, as with the other types.

### IKEv2/IPsec

sshc reaches the IKEv2/IPsec servers that the built-in VPN of Windows, macOS and phones connects to. Choose one of two ways to authenticate.

| Authentication | What you enter | How the server is checked |
|---|---|---|
| Username and password (EAP-MSCHAPv2) | The VPN username and the VPN password | Its certificate |
| Pre-shared key (PSK) | The local ID and the IPsec pre-shared key | The pre-shared key |

With a username and password, the server's certificate is verified before the password is sent.

- Paste a PEM certificate into **CA certificate** to trust only certificates that CA issued. Several certificates, intermediate CAs included, can be pasted one after another.
- Leave it blank to verify against the public certificate authorities (those in Ubuntu's `ca-certificates`).
- A server that cannot be verified is never connected to, and the password is never sent to it.

The name in the certificate is checked against **Server ID (remote ID)**.

- It defaults to the VPN server field.
- When the VPN server is given as an address but the certificate carries a hostname, give that hostname as the server ID.

A value that does not pin down one server is refused, because it would accept a certificate from any server and could hand the password exchange to the wrong one:

- One starting with `%`, such as `%any`
- One containing `*`, such as `*.example.jp`
- `0.0.0.0` or `::`, and address ranges such as `10.0.0.0/8`

With a pre-shared key, the server authenticates with the same key. The local ID is the ID the VPN server knows the client by. No CA certificate is used.

Set IKE and ESP proposals only when the VPN server does not accept the defaults. They are written as for L2TP/IPsec: the given proposals are offered first and the defaults after them, and a trailing `!` offers only the given ones.

The virtual IP address the server hands out is taken, but the routes and DNS servers it hands out are not installed.

- The tunnel is bound to an IPsec XFRM interface, so even a server that asks for every destination (`0.0.0.0/0`) to go through the tunnel leaves the container's default route alone.
- As with the other types, only the routes to the targets your connections use are added.
- A destination the server does not allow is not reached through the tunnel either.

### Tailscale

The container runs `tailscaled` and joins the tailnet as a machine of its own. The client needs no Tailscale installed. When the client has one, the container still joins as a separate machine.

The machine keeps its state in memory only, so the tailnet registers it as an ephemeral machine. Stopping the route logs it out, and the machine disappears from the tailnet's list. Every start joins as a new machine, so its address inside the tailnet changes each time.

| Field | Meaning |
|---|---|
| Tailscale key | The key that joins the tailnet |
| Tags | The tags to give the machine, written like `tag:sshc`. Up to eight, comma separated |
| Subnet routes | Choose **Use** to reach a machine behind a subnet router |
| Control server | A URL, only when you run your own, such as Headscale |

#### Kinds of key

| Key | Expiry | Tags |
|---|---|---|
| OAuth client secret (starts with `tskey-client-`) | None | Required |
| Auth key (starts with `tskey-auth-`) | 90 days at most | Optional |

An OAuth client secret is recommended because it does not expire. It needs a tag and an OAuth client with the `auth_keys` scope, created in the Tailscale admin console. [Use a Tailscale VPN](/en/vpn/tailscale) walks through the preparation and the values to enter.

sshc exchanges the OAuth client secret for an auth key every time the route starts. The machine joins without waiting for approval, even on a tailnet with device approval turned on.

With an auth key, create a reusable one. A single-use key cannot join again on the second start. Replace the key when it expires.

#### Naming the target

- Name a machine of the tailnet by its IPv4 address inside the tailnet, or by its machine name.
- To use names, leave **DNS inside the VPN** at `100.100.100.100`. Both a short name such as `pelican` and `pelican.<tailnet name>.ts.net` work.
- Name a machine behind a subnet router by its IPv4 address in that network, and use **Subnet routes**.
- A target that is neither a machine of the tailnet nor inside a subnet in use is refused.

`100.100.100.100` resolves only the names of the tailnet's machines. The global nameservers and split DNS configured for the tailnet are not used. To resolve names with a DNS server inside a subnet, enter that server's address in **DNS inside the VPN**.

#### What happens inside the container

- `tailscaled` adds routes to the tailnet's machines, and to the subnets in use, in a routing table of its own inside the container.
- As with the other types, routes and packet filters to targets are added only for the targets your connections use.
- The DNS settings the tailnet hands out and `tailscaled`'s packet filter are not used.
- `tailscaled` sends no logs to Tailscale.
- The key sits on a tmpfs inside the container and is removed once the machine has joined. It is never passed as a command argument or an environment variable.

### Naming a target inside the VPN

When a connection's `HostName` is a name, give the profile attached to it the DNS servers that can resolve it. With no DNS servers in the profile, a named target is refused; Connections points this out when you pick the profile.

The name is resolved inside the container, using those servers alone: not the host's `resolv.conf`, and not Docker's own DNS. That is what keeps a name that means something else on the host from sending the connection to the wrong machine.

Queries to those servers leave only through the tunnel. The address they returned is written to the container's output (**Logs**, `sshc vpn logs`).

A name is resolved once, the first time a connection uses it after the route opens. If it starts pointing somewhere else afterwards, take the route down and bring it up again.

## Attaching a profile to a connection

As with a password, a profile is attached from the connection's side, in either of two ways. Both write the same setting.

- Pick **VPN** on the connection's **Basic** tab in Connections
- Run `sshc vpn bind <alias> <profile>` (`sshc vpn unbind <alias>` detaches it)

The VPN screen lists the connections that use each profile. The setting is not written to `~/.ssh/config`: it is an sshc setting, not a word OpenSSH reads.

A connection with a profile takes the same route from the terminal, from SFTP and from `sshc ssh <alias>`, and reaches its own `HostName` and `Port`. When the route is not available the connection is refused rather than quietly sent over the ordinary uplink.

Which connection takes which route is visible before and after connecting. The Connections list and heading, the cards on Home and the terminal header put the VPN mark and the profile name in front of the address (`<name> › ops@10.0.0.5`), the SFTP header shows the same mark and name, and `sshc info <alias>` prints the same name on its `vpn` line.

### When you change the profile of a connection

Attaching a profile to a connection, detaching it, or replacing it with another profile stops the saved password, one-time password and startup snippet assigned to that connection, because the same `HostName` can be a different machine on the network of another VPN.

- Password and one-time password: save the Basic settings of the connection again in Connections ([Credentials and vault](/en/connections/credentials)).
- Startup snippet: assign it again on the Snippets screen ([Quick Commands and Snippets](/en/terminal/commands)).

### Removing, renaming and editing a profile

These affect the assignments differently.

| Operation | Secrets | Connections | Assignments | Running route |
|---|---|---|---|---|
| Remove | Removed | Detached. The connections stay | Stop | Stopped |
| Rename | Moved to the new name | Moved to the new name | Keep working | Stopped |
| Edit | Saved as changed | Unchanged | Keep working | Picks up the change at the next connection |

Removing:

- Attaching a profile recreated under the same name does not bring the assignments back until they are assigned again. This holds even when the profile was detached from the connections before it was removed.
- Removal needs an unlocked vault; while the vault is locked it is refused and nothing changes. Removing the settings but leaving the secrets behind would let a profile recreated under the same name pick up the old secrets.

Renaming:

- Do not delete and recreate: use **Rename** on the VPN screen or `sshc vpn rename <old name> <new name>`.
- The route does not change, so nothing needs to be assigned again.
- Renaming also needs an unlocked vault.
- The new name, whether it is taken and the vault are all checked before the route is stopped, so a refused rename leaves a route in use running.

Editing:

- **Edit** on the VPN screen or `sshc vpn edit` does not stop the assignments, even when it changes the server or the configuration file.
- To move connections to a VPN on another network, create a new profile instead of editing the existing one, and attach it to the connections. Attaching it stops the assignments, so you can check the destination before assigning them again.

## While a route comes up

`sshc vpn up` and **Connect** on the VPN screen wait until the route is usable. On a machine that does not have the image yet, the first run pulls the published image (`ghcr.io/aida0710/sshc-vpn`). If it cannot be pulled, the machine builds the image, which takes a few minutes.

```mermaid
flowchart TD
  image["Prepare the image"] --> start["Start the container"]
  start --> wait["Wait for the tunnel"]
  wait --> ready["The route is usable"]
```

How the progress shows depends on how the route was started.

| Started by | Progress |
|---|---|
| **Connect** on the VPN screen | Shows the stages in order |
| `sshc vpn up` | Not shown. It waits until the route is usable or has failed. `sshc vpn` in another terminal shows the stage in its list (for example `starting: preparing the image`) |
| Connecting to a host (the terminal, or `sshc ssh <alias>` on the command line) | Prints an `[sshc]` line while the image is being prepared, whatever the connection log setting |

## How long a route lives

A route opens when it is needed and closes when it is not. The network route and packet filter for a target are added the first time a connection uses it.

```mermaid
flowchart TD
  open["Open a connection"] --> running["The route is up"]
  running -- "No connections<br/>for ten minutes" --> stopped["Closed"]
  running -- "Disconnect,<br/>engine stops" --> stopped
  running -- "Tunnel dropped" --> stopped
  stopped -- "Open it again" --> open
```

- Connections from Terminal, SFTP, `sshc ssh <alias>`, and `sshc vpn proxy` are all counted the same way, so a route in use is never closed.
- A route that was only brought up with `sshc vpn up` or the Connect button counts from the moment it came up.
- A route whose tunnel dropped ends with its container rather than leaving the relay behind.

If you interrupt a connection with `Ctrl-C` while it is waiting, or close the page, the container that was being prepared does not remain.

Closing a route tells the VPN device first. No session is left behind on the device, so its concurrent-connection slot is freed as well.

| Backend | What it sends |
|---|---|
| OpenConnect | A logout |
| L2TP/IPsec | An L2TP disconnect, and it ends the IPsec session |
| IKEv2/IPsec | It ends the IPsec session |
| Tailscale | A logout (the machine disappears from the tailnet's list) |
| OpenVPN | Tells the server when the configuration file has `explicit-exit-notify` |

### **Disconnect** on the VPN screen

**Disconnect** closes the route and the connections that use it (Terminal, SFTP, `sshc ssh <alias>`). When connections are using the route, the screen shows how many and asks before disconnecting.

- The VPN screen keeps the state of each route current while it is open, so a route started from another screen or the command line can be disconnected without reopening the screen.
- A route that is still being opened, while its image is built or while it waits for approval, can be stopped the same way with **Disconnect** or `sshc vpn down`.
- While one route is being opened, the other profiles can still be used.
- When the screen opens, the profiles are listed right away, and each route shows "checking" until its state has been read from Docker.

Terminal does not reconnect the connections closed by **Disconnect** or `sshc vpn down` automatically. Reconnecting them automatically would start the route again right after it was disconnected. Press **Reconnect** in Terminal, or open the connection again, to start the route and connect.

Connecting again reopens the route. One that needs approval on the phone will ask for it again.

## When a route will not come up

While a route is open, the VPN screen and `sshc vpn` show the tunnel's interface, its address inside the VPN and when it opened. If that much is there, the tunnel itself is up.

A WireGuard route does not open until the peer has completed a handshake, so a wrong key or server shows a reason instead of an open route.

### When the VPN does not come up

The screen and `sshc vpn up` say why as far as it is known, for example that the WireGuard peer never completed a handshake or that PPP authentication failed. For OpenVPN they tell apart a server that refused the authentication (`AUTH_FAILED`), a failed TLS handshake, and a server that never answered. IKEv2/IPsec tells these apart:

| Message | What to check |
|---|---|
| IKEv2 authentication failed | The username, the password, the pre-shared key and the local ID |
| The VPN server's certificate could not be verified | The server ID and the CA certificate |
| The cipher suite negotiation failed | The IKE and ESP proposals |
| The VPN server does not answer | The VPN server, and that UDP ports 500 and 4500 reach it |
| The IPsec XFRM interface could not be created | Whether Docker's Linux kernel supports XFRM interfaces |

Tailscale says this when the machine could not join the tailnet:

| Message | What to check |
|---|---|
| Joining the tailnet failed | Whether the key has expired, whether the tags are the ones assigned to the OAuth client, and the control server's URL |

### When the VPN is up but the target cannot be reached

The terminal and `sshc ssh <alias>` say why:

| Message | What to check |
|---|---|
| The DNS servers inside the VPN could not resolve the destination | The profile's DNS servers and the connection's `HostName` |
| The destination did not answer or refused the connection | The connection's `HostName` and `Port`, and whether its SSH server is running |
| The destination is outside the AllowedIPs of every WireGuard [Peer] | `AllowedIPs` in the configuration file, and the connection's `HostName` |
| The destination is the VPN server's own address | The VPN server cannot be reached through its own VPN |
| The destination is not in the tailnet | The connection's `HostName`. For a machine behind a subnet router, **Subnet routes** in the profile |

When the failure will repeat until a setting is fixed (no VPN secret saved, Docker not running and so on), the terminal does not keep reconnecting.

### Reading the logs

If no reason is shown, or the tunnel is up but the target is still unreachable, read the logs: **Logs** on the VPN screen, or `sshc vpn logs <name>`. You never need to run `docker logs` yourself.

They show these two in order:

- The sshc engine's record: how the engine prepared the route (which docker it used, pulling or building the image, every docker command it ran and the output of the ones that failed). It also explains a failure that happened before the container started, such as an image that could not be built.
- The container's output: a container that failed to come up is cleaned away, but the engine keeps its output, so it can still be read the same way.

The stored secrets are replaced by `[REDACTED]`, so the output can be pasted as it is.

## Using the route from the host's `ssh`, `scp` and `git`

Called as a `ProxyCommand`, `sshc vpn proxy` lets any SSH client take the same route. Pass the target as `%h %p`; it is required.

```text
Host lab
  HostName 10.9.9.1
  ProxyCommand sshc vpn proxy tundra %h %p
```

Quote a name that contains spaces: `ProxyCommand sshc vpn proxy "Lab VPN" %h %p`.

When the target cannot be reached, it refuses rather than falling back to the ordinary uplink and says why on standard error. The handshake, the keys and `known_hosts` stay with whoever called it; sshc only carries the bytes.

## Limits

- A target is an IPv4 address or a name; IPv6 addresses are not supported. Write an IPv4 address as four numbers, as in `10.0.0.1`; shorthand such as `10.1` and numbers with a leading zero such as `010.0.0.1` are refused. The VPN server itself cannot be a target.
- Not available for hops beyond a jump host: those travel inside the first SSH connection, where the client's VPN cannot apply.
- A connection with a profile cannot also use `ProxyCommand`, which runs on the client and is therefore outside the VPN. To reach the route from a `ProxyCommand`, leave the profile off and use `sshc vpn proxy` as shown above.
- **Check reachability** does not dial a connection with a profile, because a direct dial from the client does not travel through the VPN. Use **Check authentication with saved settings** in Connections, or **Test authentication** in Diagnostics, to see whether the host answers through the VPN; it goes through the route and starts the route when it is not up. While it waits for the route to start or for your approval, the screen shows what it is waiting for. **Stop**, or leaving the screen, ends the check and stops the route from starting.
- Verified on Linux so far. IKEv2/IPsec uses the XFRM interface of Docker's Linux kernel (Linux 4.19 or later).
