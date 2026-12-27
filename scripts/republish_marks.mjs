// Republish existing Gacha Marks using unchanged onchain values, opening a three-day buffer before expiry.
// Revoked Marks (src/revoked.json) are skipped so they expire. Fails closed if the revocation list is unreadable.
// Needs secrets TESTNET_BOT_KEYSTORE (JSON) and TESTNET_BOT_PASSPHRASE. Testnet only.
import fs from 'fs';
const TESTNET_CHAIN_ID = 46630n;
const REPUBLISH_AGE = 27n * 86400n;

export function needsRepublish(appraisedAt, chainTime) {
  const last = BigInt(appraisedAt), now = BigInt(chainTime);
  if (last <= 0n || last > now) throw new Error('Invalid or missing existing appraisal timestamp');
  return now - last >= REPUBLISH_AGE;
}

export function loadRevoked(text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.revoked)) throw new Error('src/revoked.json: "revoked" must be an array');
  const set = new Set();
  for (const r of data.revoked) {
    if (!r || typeof r.grader !== 'string' || typeof r.cert !== 'string' || !/^\d{6,13}$/.test(r.cert.trim()))
      throw new Error('src/revoked.json: each entry needs grader and a numeric cert');
    set.add(r.grader.trim().toUpperCase() + ':' + r.cert.trim());
  }
  return set;
}

export function plan(certs, revoked, grader = 'PSA') {
  const publish = [], skipped = [];
  for (const cert of certs) (revoked.has(grader + ':' + cert) ? skipped : publish).push(cert);
  return { publish, skipped };
}

async function main() {
  const { ethers } = await import('ethers');
  const oc = JSON.parse(fs.readFileSync(new URL('../src/onchain.json', import.meta.url)));
  const revoked = loadRevoked(fs.readFileSync(new URL('../src/revoked.json', import.meta.url), 'utf8'));
  const { publish, skipped } = plan(Object.keys(oc.events), revoked);
  for (const cert of skipped) console.log('skipped (revoked)', cert);
  const p = new ethers.JsonRpcProvider('https://rpc.testnet.chain.robinhood.com');
  if ((await p.getNetwork()).chainId !== TESTNET_CHAIN_ID) throw new Error('Refusing a non-testnet network');
  const abi = ['function getAppraisalByCert(string,string) view returns (tuple(uint64 fmvLow,uint64 fmvPoint,uint64 fmvHigh,uint16 ltvBps,uint16 confidenceScore,uint16 compCount,uint8 confidence,uint8 risk,bool eligible,uint40 appraisedAt,address attester))',
    'function publish(string,string,uint64,uint64,uint64,uint16,uint16,uint16,uint8,uint8,bool) returns (bytes32)'];
  const reader = new ethers.Contract(oc.registry, abi, p);
  const block = await p.getBlock('latest');
  if (!block || !block.timestamp) throw new Error('Unable to read testnet block time');
  const due = [];
  // Validate every record before signing anything. An absent record must never be issued here.
  for (const cert of publish) {
    const a = await reader.getAppraisalByCert('PSA', cert, {blockTag:block.number});
    if (needsRepublish(a.appraisedAt, block.timestamp)) due.push(cert);
  }
  console.log(`${due.length} due of ${publish.length} existing non-revoked Marks at block ${block.number}`);
  if (!due.length || process.argv.includes('--dry-run')) return;
  const bot = (await ethers.Wallet.fromEncryptedJson(process.env.TESTNET_BOT_KEYSTORE, process.env.TESTNET_BOT_PASSPHRASE)).connect(p);
  const reg = reader.connect(bot);
  console.log('bot', bot.address, 'balance', ethers.formatEther(await p.getBalance(bot.address)));
  for (const cert of due) {
    const a = await reg.getAppraisalByCert('PSA', cert);
    const current = await p.getBlock('latest');
    if (!current || !current.timestamp) throw new Error('Unable to read testnet block time');
    if (!needsRepublish(a.appraisedAt, current.timestamp)) continue;
    const tx = await reg.publish('PSA', cert, a.fmvLow, a.fmvPoint, a.fmvHigh, a.ltvBps, a.confidenceScore, a.compCount, a.confidence, a.risk, a.eligible);
    await tx.wait(); console.log('republished', cert, tx.hash);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
