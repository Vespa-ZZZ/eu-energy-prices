import { setTimeout as delay } from 'node:timers/promises';
import { pushDataWithinLimit } from './charging.js';
import {
    DATASETS, FILTER_DIMENSIONS, SOURCE, apiError, buildUrl, datasetDimensions, flatten, sanitize,
} from './eurostat.js';

const USER_AGENT = 'eu-energy-prices-actor/1.0';
const BATCH = 500;
const MAX_WAIT_MS = 120000;

class InputError extends Error {}

function retryAfterMs(res) {
    const h = res.headers.get('retry-after');
    if (!h) return 0;
    if (/^\d+$/.test(h)) return Number(h) * 1000;
    const t = Date.parse(h);
    return Number.isFinite(t) ? Math.max(0, t - Date.now()) : 0;
}

function makeFetcher({ fetchImpl, sleep, intervalMs, log }) {
    let first = true;
    return async (url) => {
        for (let attempt = 0; attempt <= 3; attempt++) {
            if (!first) await sleep(attempt === 0 ? intervalMs : intervalMs * 2 ** attempt);
            first = false;
            let res;
            let text;
            try {
                res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(90000) });
                text = await res.text();
            } catch (err) {
                if (attempt === 3) throw new Error(`Network error for ${url}: ${err.message}`);
                log.warning(`Network error for ${url}, retrying`);
                continue;
            }
            let body = null;
            try { body = JSON.parse(text); } catch { /* not JSON */ }
            if (res.ok && body && !apiError(body)) return body;
            if (res.ok && !body) throw new Error(`Eurostat returned a non-JSON response for ${url}`);
            const msg = apiError(body) ?? `HTTP ${res.status}`;
            if (res.status !== 429 && res.status < 500) throw new Error(`Eurostat: ${msg}`);
            if (attempt === 3) throw new Error(`Eurostat: ${msg} (after retries)`);
            const wait = retryAfterMs(res);
            if (wait > MAX_WAIT_MS) throw new Error(`Eurostat: ${msg}; asked to wait ${Math.round(wait / 1000)} s — try again later`);
            if (wait > 0) await sleep(wait);
            log.warning(`Eurostat: ${msg}, retrying`);
        }
        throw new Error(`Request failed: ${url}`);
    };
}

const list = (v) => (Array.isArray(v) ? v : []).map((s) => String(s).trim()).filter(Boolean);

export async function run({ actor, log, fetchImpl = fetch, sleep = delay }) {
    await actor.init();
    try {
        const input = (await actor.getInput()) ?? {};
        const datasets = [...new Set(list(input.datasets))];
        if (!datasets.length) datasets.push('nrg_pc_205');
        const bad = datasets.filter((d) => !DATASETS[d]);
        if (bad.length) throw new InputError(`Unknown dataset(s): ${bad.join(', ')}`);
        const geo = [...new Set(list(input.countries).map((c) => c.toUpperCase()))];
        const filters = Object.fromEntries(FILTER_DIMENSIONS.map((d) => [d, list(input[d])]).filter(([, v]) => v.length));
        const intervalMs = Math.max(2000, Number(input.requestIntervalMs ?? 2000));
        const maxItems = Math.max(1, Math.min(Number(input.maxItems ?? 100000), 1000000));
        const includeFlags = input.includeEmpty ?? false;

        const urls = datasets.map((dataset) => {
            // Filters for dimensions a dataset does not have would make Eurostat reject the query.
            const dims = datasetDimensions(dataset);
            const own = Object.fromEntries(Object.entries(filters).filter(([d]) => dims.includes(d)));
            const skipped = Object.keys(filters).filter((d) => !dims.includes(d));
            if (skipped.length) log.info(`${dataset}: filter(s) ${skipped.join(', ')} do not apply to this dataset and were ignored.`);
            try {
                return { dataset, url: buildUrl(dataset, { geo, since: input.since || null, until: input.until || null, filters: own }) };
            } catch (err) {
                throw new InputError(err.message);
            }
        });

        const get = makeFetcher({ fetchImpl, sleep, intervalMs, log });
        let pushed = 0;
        let limitReached = false;
        for (const { dataset, url } of urls) {
            if (pushed >= maxItems) break;
            const { rows, label, updated } = flatten(await get(url));
            const meta = DATASETS[dataset];
            const out = [];
            for (const r of rows) {
                if (r.value === null && !includeFlags) continue;
                out.push({
                    dataset, datasetLabel: label, energy: meta.energy, consumer: meta.consumer, frequency: meta.frequency,
                    ...r, updated, sourceUrl: url, source: SOURCE,
                });
                if (pushed + out.length >= maxItems) break;
            }
            let saved = 0;
            for (let i = 0; i < out.length; i += BATCH) {
                const batch = out.slice(i, i + BATCH);
                const result = await pushDataWithinLimit(actor, batch);
                limitReached = result?.eventChargeLimitReached === true;
                saved += limitReached ? result.chargedCount : batch.length;
                if (limitReached) break;
            }
            pushed += saved;
            log.info(`${dataset}: ${saved} rows`);
            if (limitReached) break;
        }
        await actor.setValue('RUN_SUMMARY', { datasets, pushed, ...(limitReached && { stopReason: 'spendingLimit' }) });
        if (limitReached) log.warning('Pay-per-event charge limit reached. Stopping dataset output.');
        else if (pushed === 0) log.warning('No observations matched. Check countries, periods and filters.');
        log.info(`Done. Pushed ${pushed} rows.`);
        await actor.exit();
    } catch (err) {
        const msg = sanitize(err.message);
        log.error(err instanceof InputError ? `Invalid input: ${msg}` : msg);
        await actor.fail(msg);
    }
}
