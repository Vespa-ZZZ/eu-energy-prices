import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildUrl, flatten, apiError, FormatError, sanitize } from '../src/eurostat.js';

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

test('buildUrl encodes dataset, countries, period and dimension filters', () => {
    const u = new URL(buildUrl('nrg_pc_205', { geo: ['de', 'FR'], since: '2023-S1', until: '2025', filters: { currency: ['EUR'], tax: ['X_TAX'] } }));
    assert.equal(u.pathname, '/eurostat/api/dissemination/statistics/1.0/data/nrg_pc_205');
    assert.deepEqual(u.searchParams.getAll('geo'), ['DE', 'FR']);
    assert.equal(u.searchParams.get('sinceTimePeriod'), '2023-S1');
    assert.equal(u.searchParams.get('untilTimePeriod'), '2025');
    assert.equal(u.searchParams.get('currency'), 'EUR');
    assert.throws(() => buildUrl('nrg_pc_999'), /Unknown dataset/);
    assert.throws(() => buildUrl('nrg_pc_205', { since: '2024-H1' }), /since must be/);
    assert.throws(() => buildUrl('nrg_pc_205', { geo: ['D E'] }), /Invalid country/);
    assert.throws(() => buildUrl('nrg_pc_205', { filters: { foo: ['x'] } }), /Unknown filter/);
});

test('flatten components dataset: coordinates map back to codes and labels', () => {
    const { rows, label } = flatten(fx('nrg_pc_205_c-DE-2024.json'));
    assert.match(label, /non-household/);
    const first = rows[0];
    assert.equal(first.component, 'NRG_SUP');
    assert.equal(first.componentLabel, 'Energy and supply');
    assert.equal(first.consumptionBand, 'TOT_KWH');
    assert.equal(first.currency, 'EUR');
    assert.equal(first.geo, 'DE');
    assert.equal(first.geoName, 'Germany');
    assert.equal(first.period, '2024');
    assert.equal(first.value, 0.1204);
    assert.equal(first.flag, null);
    assert.ok(!('freq' in first));
});

test('flatten half-yearly price dataset', () => {
    const { rows } = flatten(fx('nrg_pc_204-FR.json'));
    assert.ok(rows.length > 10);
    const r = rows.find((x) => x.tax === 'I_TAX' && x.currency === 'EUR' && x.consumptionBand === 'TOT_KWH');
    assert.ok(r);
    assert.match(r.period, /^\d{4}-S[12]$/);
    assert.equal(r.product, 'E7000');
    assert.equal(typeof r.value, 'number');
});

test('flatten keeps status-only cells as null values with their flag', () => {
    const js = {
        class: 'dataset', id: ['geo', 'time'], size: [1, 2],
        dimension: { geo: { category: { index: { DE: 0 }, label: { DE: 'Germany' } } }, time: { category: { index: { 2024: 0, 2025: 1 } } } },
        value: { 0: 0.2 }, status: { 0: 'p', 1: 'c' },
    };
    const { rows } = flatten(js);
    assert.deepEqual(rows.map((r) => [r.period, r.value, r.flag]), [['2024', 0.2, 'p'], ['2025', null, 'c']]);
});

test('unexpected responses fail clearly', () => {
    assert.throws(() => flatten({ foo: 1 }), FormatError);
    const js = fx('nrg_pc_205_c-DE-2024.json');
    js.size[1] = 99;
    assert.throws(() => flatten(js), /size mismatch/);
    assert.match(apiError({ error: [{ status: 404, label: 'ERR_NOT_FOUND_4: x' }] }), /ERR_NOT_FOUND_4/);
    assert.equal(apiError({ class: 'dataset' }), null);
});

test('sanitize', () => {
    const p = ['C:', 'Users', 'someone', 'x.json'].join('\\');
    assert.equal(sanitize(`EACCES ${p}`), 'EACCES <path>');
});

test('dense and sparse value/status combinations keep exactly the real observations', () => {
    const base = {
        class: 'dataset', id: ['geo', 'time'], size: [1, 3],
        dimension: { geo: { category: { index: { DE: 0 } } }, time: { category: { index: { 2023: 0, 2024: 1, 2025: 2 } } } },
    };
    const sparseValueArrayStatus = flatten({ ...base, value: { 1: 0.3 }, status: [null, null, 'c'] }).rows;
    assert.deepEqual(sparseValueArrayStatus.map((r) => [r.period, r.value, r.flag]), [['2024', 0.3, null], ['2025', null, 'c']]);
    const denseNulls = flatten({ ...base, value: [null, 0.2, null], status: [null, 'p', null] }).rows;
    assert.deepEqual(denseNulls.map((r) => [r.period, r.value, r.flag]), [['2024', 0.2, 'p']]);
});

test('missing value member, wrong array length and duplicate positions fail', () => {
    const base = {
        class: 'dataset', id: ['geo'], size: [2],
        dimension: { geo: { category: { index: { DE: 0, FR: 1 } } } },
    };
    assert.throws(() => flatten({ ...base }), /no "value"/);
    assert.throws(() => flatten({ ...base, value: [1] }), /array length/);
    const dup = structuredClone(base);
    dup.dimension.geo.category.index = { DE: 0, FR: 0 };
    assert.throws(() => flatten({ ...dup, value: {} }), /invalid category positions/);
});
