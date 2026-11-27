import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { run } from '../src/run.js';

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

async function exec(input, respond, configureActor) {
    const records = [];
    const lifecycle = [];
    const requests = [];
    const values = new Map();
    const actor = {
        async init() {},
        async getInput() { return input; },
        async pushData(r) { records.push(...r); },
        async setValue(k, v) { values.set(k, v); },
        async exit() { lifecycle.push('exit'); },
        async fail(m) { lifecycle.push('fail', m); },
    };
    const log = { info() {}, warning() {}, error() {} };
    const fetchImpl = async (url) => { requests.push(new URL(url)); return respond(new URL(url)); };
    configureActor?.(actor, records);
    await run({ actor, log, fetchImpl, sleep: async () => {} });
    return { records, lifecycle, requests, summary: values.get('RUN_SUMMARY') };
}

test('components dataset rows carry dataset metadata and source', async () => {
    const r = await exec({ datasets: ['nrg_pc_205_c'], countries: ['DE'] }, () => new Response(fx('nrg_pc_205_c-DE-2024.json')));
    assert.deepEqual(r.lifecycle, ['exit']);
    assert.ok(r.records.length > 10);
    const x = r.records[0];
    assert.equal(x.dataset, 'nrg_pc_205_c');
    assert.equal(x.energy, 'electricity');
    assert.equal(x.consumer, 'non-household');
    assert.equal(x.source, 'Eurostat (European Commission)');
    assert.ok(x.updated);
});

test('filters only go to datasets that have the dimension', async () => {
    const r = await exec(
        { datasets: ['nrg_pc_204', 'nrg_pc_202_c'], countries: ['FR'], tax: ['I_TAX'], nrg_prc: ['NETC'], currency: ['EUR'] },
        (u) => new Response(fx(u.pathname.endsWith('nrg_pc_204') ? 'nrg_pc_204-FR.json' : 'nrg_pc_202_c-FR.json')),
    );
    const [prices, comps] = r.requests;
    assert.equal(prices.searchParams.get('tax'), 'I_TAX');
    assert.equal(prices.searchParams.get('nrg_prc'), null);
    assert.equal(comps.searchParams.get('nrg_prc'), 'NETC');
    assert.equal(comps.searchParams.get('tax'), null);
    assert.equal(comps.searchParams.get('currency'), 'EUR');
});

test('Eurostat errors and bad input fail clearly; 503 is retried', async () => {
    const err = await exec({ datasets: ['nrg_pc_205'] }, () => new Response(JSON.stringify({ error: [{ status: 400, label: 'ERR_NONEXISTING_DIMENSION' }] }), { status: 400 }));
    assert.equal(err.lifecycle[0], 'fail');
    assert.match(err.lifecycle[1], /ERR_NONEXISTING_DIMENSION/);
    const bad = await exec({ datasets: ['foo'] }, () => { throw new Error('no request expected'); });
    assert.match(bad.lifecycle[1], /Unknown dataset/);
    const period = await exec({ since: '2024-Q1' }, () => { throw new Error('no request expected'); });
    assert.match(period.lifecycle[1], /since must be/);
    let n = 0;
    const retry = await exec({ datasets: ['nrg_pc_205_c'] }, () => (n++ === 0 ? new Response('busy', { status: 503 }) : new Response(fx('nrg_pc_205_c-DE-2024.json'))));
    assert.deepEqual(retry.lifecycle, ['exit']);
});

test('maxItems caps output', async () => {
    const r = await exec({ datasets: ['nrg_pc_205_c'], maxItems: 3 }, () => new Response(fx('nrg_pc_205_c-DE-2024.json')));
    assert.equal(r.records.length, 3);
});

test('unit filter is not sent to electricity component datasets', async () => {
    const r = await exec({ datasets: ['nrg_pc_205_c', 'nrg_pc_202_c'], unit: ['KWH'] },
        (u) => new Response(fx(u.pathname.endsWith('nrg_pc_205_c') ? 'nrg_pc_205_c-DE-2024.json' : 'nrg_pc_202_c-FR.json')));
    assert.deepEqual(r.lifecycle, ['exit']);
    assert.equal(r.requests[0].searchParams.get('unit'), null);
    assert.equal(r.requests[1].searchParams.get('unit'), 'KWH');
});

test('prechecks the dataset item budget and allows non-PPE output', async () => {
    for (const [isPayPerEvent, budget] of [[true, 1], [true, 0], [false, 0]]) {
        const configureActor = (actor, records) => {
            actor.getChargingManager = () => ({
                getPricingInfo: () => ({ isPayPerEvent }),
                calculateMaxEventChargeCountWithinLimit(event) {
                    assert.equal(event, 'apify-default-dataset-item');
                    return budget - records.length;
                },
            });
        };
        const input = { datasets: ['nrg_pc_205_c'], countries: ['DE'], maxItems: 3 };
        const result = await exec(input, () => new Response(fx('nrg_pc_205_c-DE-2024.json')), configureActor);
        assert.deepEqual(result.lifecycle, ['exit']);
        assert.equal(result.records.length, isPayPerEvent ? budget : 3);
        assert.equal(result.summary.pushed, result.records.length);
        assert.equal(result.summary.stopReason, isPayPerEvent ? 'spendingLimit' : undefined);
    }
});
