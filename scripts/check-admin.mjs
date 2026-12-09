// Tests whether a password matches the ADMIN_PASSWORD_HASH_B64 value you put in Vercel (nothing is sent anywhere).
//   node scripts/check-admin.mjs
import bcrypt from "bcryptjs";
import readline from "node:readline";

const rl = readline.createInterface({ input: process.stdin });
const queue = [], waiting = []; let closed = false;
rl.on("line", (l) => (waiting.length ? waiting.shift()(l) : queue.push(l)));
rl.on("close", () => { closed = true; waiting.splice(0).forEach((w) => w("")); });
const ask = (q) => { process.stdout.write(q); return new Promise((res) => (queue.length ? res(queue.shift()) : closed ? res("") : waiting.push(res))); };

const raw = process.env.ADMIN_PASSWORD_HASH_B64 || (await ask("Paste the ADMIN_PASSWORD_HASH_B64 value from Vercel: "));
const pw = await ask("Type the admin password you expect to work: ");
rl.close();
const v = raw.trim().replace(/^["']+|["']+$/g, "").trim();
const hash = /^\$2[aby]\$/.test(v) ? v : Buffer.from(v, "base64").toString().trim();
if (!/^\$2[aby]\$\d\d\$.{53}$/.test(hash)) { console.log("\nPROBLEM: the value is not a valid hash. It was probably cut off or copied wrongly. Run  node scripts/hash.mjs  again and paste the whole line."); process.exit(1); }
console.log(bcrypt.compareSync(pw, hash) ? "\nMATCH: this password works with that hash." : "\nNO MATCH: the hash in Vercel was made from a different password than the one you typed.");
