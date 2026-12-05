// Send every plain coin in the mainnet shop wallet to one address, in one transaction (1 sat/byte).
// Refuses if the wallet holds any token coin (an exchange can't receive those). Dry run by default.
// Usage: node --env-file=../tools/wiz-harness/.env.local scripts/sweep-to.mjs <bitcoincash:address> [--send]
import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from "cashscript";
import { binToHex, cashAddressToLockingBytecode, decodeCashAddress, secp256k1, hash160, encodeLockingBytecodeP2pkh, lockingBytecodeToCashAddress } from "@bitauth/libauth";
import { makeKeys } from "../../tools/wiz-harness/testwallet.mjs";

const to = process.argv[2] ?? "";
const decoded = decodeCashAddress(to);
if (typeof decoded === "string" || decoded.prefix !== "bitcoincash") { console.error(`not a mainnet cash address: ${to}`); process.exit(2); }
const send = process.argv.includes("--send");
const provider = new ElectrumNetworkProvider("mainnet");
const priv = makeKeys(process.env.TAKEBACK_MERCHANT_MNEMONIC, "mainnet").node(0, 0).privateKey;
const from = lockingBytecodeToCashAddress({ bytecode: encodeLockingBytecodeP2pkh(hash160(secp256k1.derivePublicKeyCompressed(priv))), prefix: "bitcoincash" }).address;
if (from !== "bitcoincash:qzu4vmef4g96v9k08dfgeq8mmsj9m46qsy2p0t6h4u") throw new Error(`shop wallet key gives ${from}`);
const utxos = await provider.getUtxos(from);
if (utxos.some((u) => u.token)) { console.error("the shop wallet holds token coins; sweep them separately first"); process.exit(1); }
const have = utxos.reduce((a, u) => a + u.satoshis, 0n);
const fee = 50n + 150n * BigInt(utxos.length); // P2PKH inputs ~148 bytes each, one output, 1 sat/byte
const key = new SignatureTemplate(priv);
const tb = new TransactionBuilder({ provider });
for (const u of utxos) tb.addInput({ ...u, lockingBytecode: binToHex(cashAddressToLockingBytecode(from).bytecode) }, key.unlockP2PKH());
tb.addOutput({ to, amount: have - fee });
console.log(`from ${from}: ${have.toLocaleString()} sats in ${utxos.length} coins -> ${(have - fee).toLocaleString()} sats to ${to} (fee ${fee} sats)`);
if (send) console.log(`sent: ${(await tb.send()).txid}`); else { tb.build(); console.log("dry run; rerun with --send"); }
process.exit(0);
