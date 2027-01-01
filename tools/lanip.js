// Wypisuje najbardziej prawdopodobny adres IPv4 komputera w sieci domowej (do wpisania w grze / na iPadzie).
// Pomija adaptery wirtualne (WSL, Hyper-V, VirtualBox, VMware, Docker, VPN).
import os from 'node:os';

const VIRTUAL = /vethernet|wsl|hyper-v|virtualbox|vmware|vbox|docker|loopback|tailscale|zerotier|hamachi|vpn|tap|tun/i;

function rank(ip) {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m && m[1] >= 16 && m[1] <= 31) return 2;
  return 9;
}

const found = [];
for (const [name, list] of Object.entries(os.networkInterfaces())) {
  if (VIRTUAL.test(name)) continue;
  for (const n of list || []) {
    if (n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.')) found.push(n.address);
  }
}
found.sort((a, b) => rank(a) - rank(b));
if (found[0]) console.log(found[0]);
