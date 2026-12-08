---
title: Use a Tailscale VPN
description: Prepare a Tailscale key and reach a machine of your tailnet through a VPN route that belongs to one connection.
---

# Use a Tailscale VPN

These steps take you from an empty tailnet configuration to an SSH connection that reaches a machine of the tailnet through a VPN route of its own. The machine that runs sshc needs no Tailscale installed. When it has one, its configuration stays unchanged.

How the route works and what each field means is in [Per-connection VPN](/en/features/vpn#tailscale).

## What you need

- Docker running on the machine that runs sshc
- An account that can use the tailnet's admin console (Owner, Admin, IT admin, or Network admin)

## Choose a key

Two kinds of key join a tailnet. Both go into **Tailscale key** in the VPN profile.

| Key | Expiry | Preparation |
|---|---|---|
| OAuth client secret | None | Create a tag and an OAuth client |
| Auth key | 90 days at most | Create the key |

An OAuth client secret is recommended for long-term use. To try the route quickly, an [auth key](#with-an-auth-key) takes less preparation.

## 1. Create a tag

A machine that joins with an OAuth client secret needs a tag. A tag exists once the `tagOwners` section of the tailnet policy file names it.

1. Open **Access controls** in the Tailscale admin console.
2. Add the following line to `tagOwners` in the policy file and save. Add the whole section when the file has no `tagOwners`.

```json
{
  "tagOwners": {
    "tag:sshc": ["autogroup:admin"]
  }
}
```

`tag:sshc` is the name of the tag, and you choose what follows `tag:`. `autogroup:admin` says that the admins of the tailnet may give this tag to a machine.

## 2. Create an OAuth client

1. Open **Trust credentials** under **Settings** in the admin console.
2. Select **Credential**, then **OAuth**.
3. In the list of scopes, select **Write** for the auth key scope (`auth_keys`). Select no other scope.
4. For the tags, select the `tag:sshc` you created in step 1.
5. Select **Generate credential**.
6. Copy the client secret that appears (it starts with `tskey-client-`).

::: warning
The client secret is never shown again after you close this page. If you closed it before copying, create the OAuth client again.
:::

sshc takes only the client secret. The client ID is not used.

## 3. Check that the target is reachable

The machine of sshc joins the tailnet as a machine tagged `tag:sshc`. A policy file that still has its initial content (every machine may reach every other) needs no change.

When the policy file restricts traffic, allow `tag:sshc` to reach the SSH port of your targets. This example allows port 22 of the machines tagged `tag:server`.

```json
{
  "grants": [
    {
      "src": ["tag:sshc"],
      "dst": ["tag:server"],
      "ip": ["tcp:22"]
    }
  ]
}
```

## 4. Create the VPN profile

Under **Add a VPN profile** on the VPN screen, enter the following and save.

| Field | Value |
|---|---|
| Name | Your choice (for example `tailnet`) |
| Type | Tailscale |
| DNS inside the VPN | Leave `100.100.100.100` |
| Tailscale key | The client secret from step 2 |
| Tags | `tag:sshc` |
| Subnet routes | Do not use |
| Control server | Blank |

The key is kept in the vault. Unlock the vault first when it is locked.

On the CLI, run `sshc vpn add tailnet` and choose `tailscale` as the type. It asks for the same fields as the screen.

## 5. Attach it to a connection

1. Choose the connection in **Connections**, and select the profile from step 4 as **VPN profile** on the **Display & terminal** tab.
2. Set the connection's `HostName` to the machine's name or IPv4 address in the tailnet.

`HostName` accepts any of the following.

| Form | Example |
|---|---|
| Machine name | `pelican` |
| MagicDNS name | `pelican.<tailnet name>.ts.net` |
| IPv4 address inside the tailnet | `100.64.0.10` |

On the CLI, attach it with `sshc vpn bind <alias> tailnet`.

## 6. Connect

Connect as usual from Terminal, SFTP, or `sshc ssh <alias>`. The first connection starts the route, which joins the tailnet within a few seconds. The headers of Terminal and SFTP show **VPN: tailnet**.

While the route runs, **Machines** in the Tailscale admin console lists a machine named `sshc-` followed by the profile name, such as `sshc-tailnet`. Stopping the route removes the machine from the list.

## With an auth key

An auth key needs neither a tag nor an OAuth client. Replace the key when it expires.

1. Open **Keys** under **Settings** in the admin console and select **Generate auth key**.
2. Enable **Reusable**. A single-use key cannot join when the route starts a second time.
3. Select **Generate key** and copy the key that appears (it starts with `tskey-auth-`).
4. Enter it as **Tailscale key** in the VPN profile. **Tags** may stay blank.

A machine that joins with an auth key without tags counts as a machine of the user who created the key.

## Reach a machine behind a subnet router

To reach a machine inside a network that a subnet router advertises, rather than a machine of the tailnet:

1. Set **Subnet routes** to **Use** in the VPN profile.
2. Set the connection's `HostName` to the machine's IPv4 address in that network.
3. When the policy file restricts traffic, also allow `tag:sshc` to reach that network.

To resolve names with a DNS server inside that network, enter its address in **DNS inside the VPN**. `100.100.100.100` resolves only the names of the tailnet's machines.

## When it does not work

| Message | What to check |
|---|---|
| Joining the tailnet failed | Whether the whole key was pasted. Whether **Tags** matches the tag assigned to the OAuth client. Whether the OAuth client has **Write** for `auth_keys`. Whether the auth key has expired |
| The destination is not in the tailnet | Whether the connection's `HostName` is a name or address of a machine of the tailnet. For a machine behind a subnet router, whether **Subnet routes** is set to **Use** |
| The DNS servers inside the VPN could not resolve the destination | Whether **DNS inside the VPN** is `100.100.100.100`. Whether the machine name matches what **Machines** in the admin console shows |
| The destination did not answer or refused the connection | Whether the policy file allows `tag:sshc` to reach port 22 of the target. Whether an SSH server runs on the target |

How to read the logs is in [When a route will not come up](/en/features/vpn#when-a-route-will-not-come-up).
