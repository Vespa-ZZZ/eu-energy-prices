// Pure helpers for Eurostat energy price datasets (JSON-stat 2.0 from the dissemination API).
// API: https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-getting-started/api
// Reuse policy: https://ec.europa.eu/eurostat/help/copyright-notice

export const API = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/';
export const SOURCE = 'Eurostat (European Commission)';

export const DATASETS = {
    nrg_pc_204: { energy: 'electricity', consumer: 'household', kind: 'prices', frequency: 'half-yearly' },
    nrg_pc_205: { energy: 'electricity', consumer: 'non-household', kind: 'prices', frequency: 'half-yearly' },
    nrg_pc_202: { energy: 'gas', consumer: 'household', kind: 'prices', frequency: 'half-yearly' },
    nrg_pc_203: { energy: 'gas', consumer: 'non-household', kind: 'prices', frequency: 'half-yearly' },
    nrg_pc_204_c: { energy: 'electricity', consumer: 'household', kind: 'components', frequency: 'yearly' },
    nrg_pc_205_c: { energy: 'electricity', consumer: 'non-household', kind: 'components', frequency: 'yearly' },
    nrg_pc_202_c: { energy: 'gas', consumer: 'household', kind: 'components', frequency: 'yearly' },
    nrg_pc_203_c: { energy: 'gas', consumer: 'non-household', kind: 'components', frequency: 'yearly' },
};

// Optional dimension filters the user may set; passed to the API as query parameters.
export const FILTER_DIMENSIONS = ['nrg_cons', 'currency', 'tax', 'nrg_prc', 'unit'];

// Filterable dimensions per dataset (sending a dimension a dataset does not have is an API error).
export function datasetDimensions(dataset) {
    const d = DATASETS[dataset];
    if (!d) return [];
    if (d.kind === 'prices') return ['nrg_cons', 'unit', 'tax', 'currency'];
    return d.energy === 'gas' ? ['nrg_prc', 'nrg_cons', 'currency', 'unit'] : ['nrg_prc', 'nrg_cons', 'currency'];
}

const CODE = /^[A-Za-z0-9_-]{1,40}$/;
const PERIOD = /^\d{4}(-S[12])?$/;

export class FormatError extends Error {}

export function buildUrl(dataset, { geo = [], since, until, filters = {} } = {}) {
    if (!DATASETS[dataset]) throw new Error(`Unknown dataset "${dataset}".`);
    const url = new URL(API + dataset);
    url.searchParams.set('lang', 'en');
    for (const g of geo) {
        if (!CODE.test(g)) throw new Error(`Invalid country code "${g}".`);
        url.searchParams.append('geo', g.toUpperCase());
    }
    if (since) {
        if (!PERIOD.test(since)) throw new Error('since must be YYYY or YYYY-S1/S2.');
        url.searchParams.set('sinceTimePeriod', since);
    }
    if (until) {
        if (!PERIOD.test(until)) throw new Error('until must be YYYY or YYYY-S1/S2.');
        url.searchParams.set('untilTimePeriod', until);
    }
    for (const [dim, values] of Object.entries(filters)) {
        if (!FILTER_DIMENSIONS.includes(dim)) throw new Error(`Unknown filter "${dim}".`);
        for (const v of values ?? []) {
            if (!CODE.test(v)) throw new Error(`Invalid ${dim} code "${v}".`);
            url.searchParams.append(dim, v);
        }
    }
    return url.href;
}

/** Eurostat error envelope -> message, or null. */
export function apiError(body) {
    const e = Array.isArray(body?.error) ? body.error[0] : body?.error;
    return e ? `${e.label ?? 'Eurostat error'}${e.status ? ` (status ${e.status})` : ''}` : null;
}

const DIM_FIELDS = {
    geo: ['geo', 'geoName'],
    time: ['period', null],
    nrg_cons: ['consumptionBand', 'consumptionBandLabel'],
    nrg_prc: ['component', 'componentLabel'],
    tax: ['tax', 'taxLabel'],
    currency: ['currency', 'currencyLabel'],
    unit: ['unit', 'unitLabel'],
    siec: ['product', 'productLabel'],
    freq: [null, null],
};

/**
 * Flatten a JSON-stat 2.0 dataset into one row per observation (values and status-only cells).
 * Missing values are null (never 0); `flag` carries the Eurostat status flag (e.g. "p" provisional).
 */
export function flatten(js) {
    if (js?.class !== 'dataset' || !Array.isArray(js.id) || !Array.isArray(js.size) || js.id.length !== js.size.length) {
        throw new FormatError('Unexpected Eurostat response (not a JSON-stat dataset)');
    }
    const dims = js.id.map((id, k) => {
        const cat = js.dimension?.[id]?.category;
        if (!cat?.index) throw new FormatError(`Dimension "${id}" has no category index`);
        const codes = Array.isArray(cat.index)
            ? cat.index
            : Object.entries(cat.index).sort((a, b) => a[1] - b[1]).map(([code]) => code);
        if (codes.length !== js.size[k]) throw new FormatError(`Dimension "${id}" size mismatch`);
        if (!Array.isArray(cat.index)) {
            const positions = Object.values(cat.index);
            if (new Set(positions).size !== positions.length || positions.some((p) => !Number.isInteger(p) || p < 0 || p >= codes.length)) {
                throw new FormatError(`Dimension "${id}" has invalid category positions`);
            }
        }
        return { id, codes, labels: cat.label ?? {} };
    });
    const total = js.size.reduce((a, b) => a * b, 1);
    const values = js.value;
    if (values === null || typeof values !== 'object') throw new FormatError('Eurostat response has no "value" member');
    if (Array.isArray(values) && values.length !== total) throw new FormatError('Eurostat "value" array length does not match the dimension sizes');
    const status = js.status ?? {};
    const get = (obj, i) => (Array.isArray(obj) ? obj[i] : obj[String(i)]);
    // An observation exists where there is a value or a real status flag (sparse or dense form, any mix).
    const keysOf = (obj) => (Array.isArray(obj) ? obj.map((_, i) => i) : Object.keys(obj).map(Number));
    const indices = [...new Set([...keysOf(values), ...keysOf(status)])]
        .filter((i) => get(values, i) != null || get(status, i) != null);
    const rows = [];
    for (const index of indices.sort((a, b) => a - b)) {
        if (!Number.isInteger(index) || index < 0 || index >= total) throw new FormatError(`Observation index ${index} out of range`);
        let rest = index;
        const row = {};
        for (let k = dims.length - 1; k >= 0; k--) {
            const d = dims[k];
            const pos = rest % d.codes.length;
            rest = Math.floor(rest / d.codes.length);
            const code = d.codes[pos];
            const [field, labelField] = DIM_FIELDS[d.id] ?? [d.id, `${d.id}Label`];
            if (field) row[field] = code;
            if (labelField) row[labelField] = d.labels[code] ?? null;
        }
        const v = get(values, index);
        row.value = typeof v === 'number' && Number.isFinite(v) ? v : null;
        row.flag = get(status, index) ?? null;
        rows.push(row);
    }
    return { rows, label: js.label ?? null, updated: js.updated ?? null };
}

export function sanitize(message) {
    return String(message)
        .replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s'"`)]*/g, '<path>')
        .replace(/\/(?:home|Users|root|tmp|var|usr)\/[^\s'"`)]*/g, '<path>');
}
