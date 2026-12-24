import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

import { pathToFileURL } from 'node:url'

export async function publish(env, requestApi = fetch, load = readFile) {
  const { CWS_ACCESS_TOKEN, CWS_PUBLISHER_ID, CWS_EXTENSION_ID } = env;
  if (!CWS_ACCESS_TOKEN || !/^[A-Za-z0-9_-]+$/.test(CWS_PUBLISHER_ID ?? '') ||
      CWS_EXTENSION_ID !== 'oiohioehjoedmelhdibhmnpoeaiajcgl') {
    throw new Error('Chrome Web Store token, publisher ID, and extension ID are required.');
  }

  const version = JSON.parse(await load('manifest.template.json', 'utf8')).version;
  const item = `publishers/${CWS_PUBLISHER_ID}/items/${CWS_EXTENSION_ID}`;
  const base = 'https://chromewebstore.googleapis.com';

  async function request(operation, { method = 'GET', body, media = false } = {}) {
    const res = await requestApi(`${base}${media ? '/upload' : ''}/v2/${item}:${operation}`, {
      redirect: "error", method,
      headers: {
        Authorization: `Bearer ${CWS_ACCESS_TOKEN}`,
        ...(body && { 'Content-Type': media ? 'application/zip' : 'application/json' }),
      },
      body,
      signal: AbortSignal.timeout(60_000),
    });
    const result = await res.json();
    if (!res.ok) {
      throw new Error(`${operation}: HTTP ${res.status} ${result.error?.message ?? ''}`);
    }
    return result;
  }

  const status = await request('fetchStatus');
  if (status.name !== item || status.itemId !== CWS_EXTENSION_ID) {
    throw new Error('Chrome Web Store returned an unexpected item.');
  }


  const published = status.publishedItemRevisionStatus?.distributionChannels ?? [];
  const submitted = status.submittedItemRevisionStatus;
  if (status.lastAsyncUploadState === 'IN_PROGRESS') throw Error('前回のアップロードが進行中です。')
  if (published.some(channel => channel.crxVersion === version)) {
    console.log(`${version} is already published.`);
    return;
  }
  if (submitted?.state === 'PENDING_REVIEW' || submitted?.state === 'STAGED') {
    if (submitted.distributionChannels?.some(channel => channel.crxVersion === version)) {
      console.log(`${version} was already submitted (${submitted.state}).`);
      return;
    }
    throw new Error(`Another revision is ${submitted.state}. Rerun after its review completes.`);
  }

  const zip = await load(`dist/facility-sync-${version}.zip`);
  let { uploadState } = await request('upload', { method: 'POST', body: zip, media: true });
  for (let poll = 0; uploadState === 'IN_PROGRESS' && poll < 24; poll += 1) {
    await delay(5_000);
    uploadState = (await request('fetchStatus')).lastAsyncUploadState;
  }
  if (uploadState !== 'SUCCEEDED') throw new Error(`Upload did not succeed: ${uploadState}`);

  const result = await request('publish', {
    method: 'POST',
    body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH', skipReview: false }),
  });
  console.log(`Submitted ${version} to the Chrome Web Store: ${result.state ?? 'status not returned'}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await publish(process.env)
