# A throwaway Linux "server" for trying Asciide over SSH.
# Built and started by test-env/up.ps1; see test-env/README.md.
FROM node:20-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server git less nano procps ca-certificates python3 \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /run/sshd \
 && useradd -m -s /bin/bash tester \
 && printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\nAllowUsers tester\nPrintMotd yes\n' > /etc/ssh/sshd_config.d/asciide-test.conf \
 && echo 'export LANG=C.UTF-8' > /etc/profile.d/lang.sh

# Asciide itself, installed like a user would: dependencies first, then the code.
COPY package.json package-lock.json /opt/asciide/
RUN cd /opt/asciide && npm ci --omit=dev --no-audit --no-fund
# A Python language server, so completions and errors can be tried.
RUN npm install -g pyright@1 --no-audit --no-fund
COPY bin /opt/asciide/bin
COPY src /opt/asciide/src
RUN sed -i 's/\r$//' /opt/asciide/bin/asciide.js \
 && chmod +x /opt/asciide/bin/asciide.js \
 && ln -s /opt/asciide/bin/asciide.js /usr/local/bin/asciide \
 && ln -s /opt/asciide/bin/asciide.js /usr/local/bin/acd

COPY test-env/motd /etc/motd
COPY test-env/seed.sh /opt/seed.sh
COPY test-env/.keys/id_ase.pub /home/tester/.ssh/authorized_keys
RUN sed -i 's/\r$//' /opt/seed.sh /etc/motd \
 && chown -R tester:tester /home/tester/.ssh \
 && chmod 700 /home/tester/.ssh \
 && chmod 600 /home/tester/.ssh/authorized_keys \
 && su tester -c 'bash /opt/seed.sh'

EXPOSE 22
CMD ["/usr/sbin/sshd", "-D", "-e"]
