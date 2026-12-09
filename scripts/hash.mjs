// Makes the value for ADMIN_PASSWORD_HASH_B64.
//   node scripts/hash.mjs            (recommended: it asks for the password, so the terminal cannot mangle $ ! or quotes)
//   node scripts/hash.mjs 'MyPass'   (use SINGLE quotes)
import bcrypt from "bcryptjs";
import readline from "node:readline/promises";

let pw = process.argv[2];
if (pw === undefined) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); pw = await rl.question("Admin password (min 10 characters): "); rl.close(); }
if (!pw || pw.length < 10) { console.error("Use a password of at least 10 characters."); process.exit(1); }
const hash = bcrypt.hashSync(pw, 12);
console.log(bcrypt.compareSync(pw, hash) ? "Self-check OK. Put this ONE line in ADMIN_PASSWORD_HASH_B64:\n" : "Self-check FAILED");
console.log(Buffer.from(hash).toString("base64"));
