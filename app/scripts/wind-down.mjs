// Wind down the mainnet demo: gather the demo faucet's coins, the test buyer's plain coins and most of
// the refund float into the shop wallet (the merchant address), in three transactions. Receipt tokens
// stay where they are, and each minter keeps KEEP sats so the shop still works and our own unrefunded
// test receipts stay refundable. With --all, everything moves: the receipt tokens and the minters'
// minting tokens are burned, which closes the mainnet shop for good. Dry run by default; --send broadcasts.
// Usage: node --env-file=../tools/wiz-harness/.env.local scripts/wind-down.mjs [--all] [--send]
import { readFileSync } from "node:fs";
import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from "cashscript";
import { binToHex, hexToBin, cashAddressToLockingBytecode, sha256, utf8ToBin, secp256k1, hash160, encodeLockingBytecodeP2pkh, lockingBytecodeToCashAddress } from "@bitauth/libauth";
import { minterContract, isMinterUtxo } from "../src/lib/takeback.ts";
import { makeKeys } from "../../tools/wiz-harness/testwallet.mjs";

const all = process.argv.includes("--all");
const KEEP = all ? 0n : 5_000n; // sats left in each minter
const send = process.argv.includes("--send");
const shop = JSON.parse(readFileSync(new URL("../src/shop/mainnet.json", import.meta.url), "utf8"));
const provider = new ElectrumNetworkProvider("mainnet");
const lbHex = (a) => binToHex(cashAddressToLockingBytecode(a).bytecode);
const addrOf = (priv) => lockingBytecodeToCashAddress({ bytecode: encodeLockingBytecodeP2pkh(hash160(secp256k1.derivePublicKeyCompressed(priv))), prefix: "bitcoincash" }).address;
const mk = makeKeys(process.env.TAKEBACK_MERCHANT_MNEMONIC, "mainnet");
const bk = makeKeys(process.env.MAINNET_TEST_MNEMONIC, "mainnet");
const shopWallet = addrOf(mk.node(0, 0).privateKey);
const faucetPriv = sha256.hash(utf8ToBin(`takeback-mainnet-faucet:${binToHex(mk.node(0, 1).privateKey)}`));
const sources = [
  { name: "demo faucet", priv: faucetPriv, expect: "bitcoincash:qqyerzcpssjly3y0nj3z6jq3cvs2ed8q85lj9nkfny" },
  { name: "test buyer", priv: bk.node(0, 0).privateKey, expect: "bitcoincash:qrr4uprqpan9pa3va89axd9leax2cq8xkswywauqa9" },
];
if (shopWallet !== "bitcoincash:qzu4vmef4g96v9k08dfgeq8mmsj9m46qsy2p0t6h4u") throw new Error(`shop wallet key gives ${shopWallet}`);
console.log(`destination (shop wallet): ${shopWallet}`);
let total = 0n;

for (const s of sources) {
  const addr = addrOf(s.priv);
  if (addr !== s.expect) throw new Error(`${s.name} key gives ${addr}, expected ${s.expect}`);
  const utxos = await provider.getUtxos(addr);
  const plain = utxos.filter((u) => all || !u.token), tokens = utxos.filter((u) => !all && u.token);
  const have = plain.reduce((a, u) => a + u.satoshis, 0n);
  if (!plain.length) { console.log(`${s.name}: no plain coins`); continue; }
  const fee = 50n + 150n * BigInt(plain.length);
  const tb = new TransactionBuilder({ provider });
  const key = new SignatureTemplate(s.priv);
  for (const u of plain) tb.addInput({ ...u, lockingBytecode: lbHex(addr) }, key.unlockP2PKH());
  tb.addOutput({ to: shopWallet, amount: have - fee });
  console.log(`${s.name} ${addr}: ${have.toLocaleString()} sats in ${plain.length} coins -> ${(have - fee).toLocaleString()} to the shop wallet (fee ${fee}); left in place: ${tokens.length} token coins (${tokens.reduce((a, u) => a + u.satoshis, 0n).toLocaleString()} sats)`);
  total += have - fee;
  if (send) console.log(`  sent: ${(await tb.send()).txid}`); else tb.build();
}

const minters = (await provider.getUtxos(shop.minterAddress)).filter((u) => isMinterUtxo(u) && u.token.category === shop.category);
const float = minters.reduce((a, u) => a + u.satoshis, 0n);
const keys = { merchantPkh: hexToBin(shop.merchantPkh), refundPk: hexToBin(shop.refundPk), ownerPk: hexToBin(shop.ownerPk) };
const minter = minterContract(keys, provider);
const owner = new SignatureTemplate(mk.node(0, 2).privateKey);
const fee = 600n + 900n * BigInt(minters.length); // each admin input carries the whole contract
const out = float - KEEP * BigInt(minters.length) - fee;
const tb = new TransactionBuilder({ provider });
for (const m of minters) tb.addInput({ ...m, lockingBytecode: lbHex(shop.minterAddress) }, minter.unlock.admin(owner));
if (!all) for (const m of minters) tb.addOutput({ to: minter.tokenAddress, amount: KEEP, token: m.token });
tb.addOutput({ to: shopWallet, amount: out });
console.log(`refund float: ${float.toLocaleString()} sats in ${minters.length} minters -> ${out.toLocaleString()} to the shop wallet (fee ${fee}); ${all ? "minting tokens burned: the mainnet shop closes" : `each minter keeps ${KEEP.toLocaleString()} sats and its minting token`}`);
total += out;
if (send) console.log(`  sent: ${(await tb.send()).txid}`); else tb.build();
console.log(`${send ? "moved" : "would move"} ${total.toLocaleString()} sats into the shop wallet${send ? "" : " (dry run; rerun with --send)"}`);
process.exit(0);
