# エンジンの起動・停止・更新を、実際の systemd のユーザーサービスで確かめるためのマシン。
# systemd が PID 1 で動き、tester（linger あり）のユーザーの systemd がログインなしで起動する。
FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      systemd systemd-sysv dbus dbus-user-session ca-certificates procps util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 1001 -s /bin/bash tester \
    && mkdir -p /var/lib/systemd/linger && touch /var/lib/systemd/linger/tester
CMD ["/sbin/init"]
