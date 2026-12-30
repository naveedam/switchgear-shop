// Copies every file in every storage bucket from the old project to the new one.
// Needs OLD_URL, OLD_SERVICE_KEY, NEW_URL, NEW_SERVICE_KEY. Safe to re-run: files already there are skipped.
import { createClient } from '@supabase/supabase-js';
import { appendFileSync } from 'node:fs';

const need = (k) => { if (!process.env[k]) { console.error(`${k} is missing`); process.exit(1); } return process.env[k]; };
const oldC = createClient(need('OLD_URL'), need('OLD_SERVICE_KEY'), { auth: { persistSession: false } });
const newC = createClient(need('NEW_URL'), need('NEW_SERVICE_KEY'), { auth: { persistSession: false } });
const summary = (s) => { console.log(s); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, s + '\n'); };
const skip = (process.env.SKIP_BUCKETS || '').split(',').map((s) => s.trim()).filter(Boolean);

async function listAll(client, bucket, prefix = '') {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client.storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`${bucket}/${prefix}: ${error.message}`);
    for (const e of data) {
      const path = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.id === null) out.push(...await listAll(client, bucket, path)); // folder
      else out.push({ path, type: e.metadata?.mimetype });
    }
    if (data.length < 1000) break;
  }
  return out;
}

const { data: buckets, error } = await oldC.storage.listBuckets();
if (error) { console.error(error.message); process.exit(1); }
summary('# Files copied\n\n| Bucket | Files in old | Copied now | Already there | Failed |\n|---|---:|---:|---:|---:|');
let failedTotal = 0;
for (const b of buckets) {
  if (skip.includes(b.id)) { summary(`| ${b.id} | skipped | | | |`); continue; }
  const { data: nb } = await newC.storage.getBucket(b.id);
  if (!nb) {
    const { error: ce } = await newC.storage.createBucket(b.id, { public: b.public, fileSizeLimit: b.file_size_limit ?? undefined, allowedMimeTypes: b.allowed_mime_types ?? undefined });
    if (ce) { summary(`| ${b.id} | | | | could not create bucket: ${ce.message} |`); continue; }
  }
  const files = await listAll(oldC, b.id);
  const have = new Set((await listAll(newC, b.id)).map((f) => f.path));
  let copied = 0, already = 0, failed = 0;
  for (const f of files) {
    if (have.has(f.path)) { already++; continue; }
    const { data: blob, error: de } = await oldC.storage.from(b.id).download(f.path);
    if (de) { failed++; console.error(`download ${b.id}/${f.path}: ${de.message}`); continue; }
    const { error: ue } = await newC.storage.from(b.id).upload(f.path, blob, { contentType: f.type || blob.type || undefined, upsert: false });
    if (ue && !/exists/i.test(ue.message)) { failed++; console.error(`upload ${b.id}/${f.path}: ${ue.message}`); continue; }
    copied++;
  }
  failedTotal += failed;
  summary(`| ${b.id} | ${files.length} | ${copied} | ${already} | ${failed} |`);
}
summary(failedTotal ? `\n**${failedTotal} files failed** — re-run this step; it only retries what's missing.` : '\nAll files are in the new project.');
