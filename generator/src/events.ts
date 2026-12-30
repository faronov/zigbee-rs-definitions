// The `action` event entity a definition's button events make together:
// IKEA's commands (./ikea.ts) and presses a device reports as an attribute.
//
// A definition's `action` entity replaces the hub's generic one (same key and
// endpoint, spec 3.3), so it repeats the generic events (spec 5.4) of every
// cluster the definition handles: `on`, `brightness_step_up`, ... keep firing
// under the names they have without the definition, next to zhc's names for
// what the generic tier does not know. Those of a cluster the definition does
// not handle do not fire: zhc has no action for them either.
import type {Ctx} from './ctx';
import {checkArgs, untr} from './ctx';
import type {ExtTranslator} from './modern';

export const ON_OFF = 0x0006;
export const LEVEL = 0x0008;
export const SCENES = 0x0005;

interface Actions {
    events: string[];
    triggers: any[];
    /** Clusters whose generic events the device has no button for. */
    without: Set<number>;
    /** Every action zhc lists must be one of the entity's events. */
    whole: boolean;
}

export const cmd = (cluster: number, id: number, event: string, attrs?: Record<string, string>) => ({cmd: {cluster, id}, event, ...(attrs ? {attrs} : {})});
export const str = (s: string) => JSON.stringify(s);
const upDown = (what: string) => `lookup(payload[0], {0: "brightness_${what}_up", 1: "brightness_${what}_down"})`;
const STEP = {step_size: 'payload[1]', transition_time: 'u16le(payload, 2)'};

/** The hub's generic `action` events by cluster (hub-devices `remote_action`). */
const GENERIC: [number, string[], any[]][] = [
    [ON_OFF, ['off', 'on', 'toggle'],
        ([[0x00, 'off'], [0x01, 'on'], [0x02, 'toggle'], [0x40, 'off'], [0x42, 'on']] as [number, string][]).map(([id, ev]) => cmd(ON_OFF, id, str(ev)))],
    [LEVEL, ['brightness_move_up', 'brightness_move_down', 'brightness_step_up', 'brightness_step_down', 'brightness_stop', 'brightness_move_to_level'], [
        ...[0x01, 0x05].map((id) => cmd(LEVEL, id, upDown('move'), {rate: 'payload[1]'})),
        // `level: null` is no attribute (the hub leaves null ones out): zdefc
        // refuses attrs whose names do not first appear in alphabetical order
        // in the definition, and `level` and `step_size` share `transition_time`
        // (zigbee-rs-hub#417).
        cmd(LEVEL, 0x02, upDown('step'), {level: 'null', ...STEP}),
        cmd(LEVEL, 0x06, upDown('step'), STEP),
        ...[0x03, 0x07].map((id) => cmd(LEVEL, id, str('brightness_stop'))),
        ...[0x00, 0x04].map((id) => cmd(LEVEL, id, str('brightness_move_to_level'), {level: 'payload[0]', transition_time: 'u16le(payload, 1)'})),
    ]],
    [SCENES, ['recall_scene'], [cmd(SCENES, 0x05, str('recall_scene'), {group: 'u16le(payload, 0)', scene: 'payload[2]'})]],
];

/** zhc's generic command extends: the cluster whose events they stand for. */
export const GENERIC_CLUSTERS_OF: Record<string, number> = {'m.commandsOnOff': ON_OFF, 'm.commandsLevelCtrl': LEVEL, 'm.commandsScenes': SCENES};

const actions = new WeakMap<Ctx, Actions>();

export function addEvents(ctx: Ctx, events: string[], triggers: any[], whole = false): Actions {
    const r = actions.get(ctx) ?? {events: [], triggers: [], without: new Set<number>(), whole: false};
    actions.set(ctx, r);
    for (const e of events) if (!r.events.includes(e)) r.events.push(e);
    r.triggers.push(...triggers);
    r.whole ||= whole;
    ctx.flags.add('generic');
    return r;
}

/** Clusters whose commands or reports the definition's own events come from. */
export function eventClusters(ctx: Ctx): Set<number> {
    return new Set((actions.get(ctx)?.triggers ?? []).map((t) => (t.cmd ?? t.attr).cluster));
}

/** Adds the `action` entity of a definition with own button events; `used`:
 * the clusters whose generic command events it handles as well. */
export function actionEntity(ctx: Ctx, used: Set<number>) {
    const r = actions.get(ctx);
    if (!r) return;
    const generic = GENERIC.filter(([cluster]) => used.has(cluster) && !r.without.has(cluster));
    const event_types = [...new Set([...generic.flatMap(([, events]) => events), ...r.events])];
    if (r.whole) {
        const exposed = ctx.exposes.filter((x) => x.expose?.name === 'action').flatMap((x) => (x.expose.values ?? []).map(String));
        const missing = exposed.filter((a) => !event_types.includes(a));
        if (missing.length) {
            // Some of its actions have no translation: the hub's generic
            // events stay as they are.
            ctx.fail('action', `no source for ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ', ...' : ''}`);
            return;
        }
        ctx.claim(ctx.exposes.map((x) => x.expose).filter((e) => e?.name === 'action'));
    }
    // The generic entity's endpoint, the remote's first (all have endpoint 1);
    // without it the hub would take that of the first trigger with one.
    const ep = r.triggers.some((t) => (t.cmd ?? t.attr).ep !== undefined) ? {ep: 1} : {};
    ctx.addEntity({key: 'action', platform: 'event', device_class: 'button', ...ep, event_types,
        triggers: [...generic.flatMap(([, , triggers]) => triggers), ...r.triggers]});
}

// ---- presses reported as an attribute -----------------------------------------

const WIDTH: Record<string, number> = {bool: 2, u8: 256, enum8: 256, map8: 256, u16: 65536, enum16: 65536, map16: 65536};
/** What a converter must not use: it would not be a function of the value and
 * the endpoint alone (state between messages, timers, user options, ...). */
const IMPURE = /globalStore|\bstore\.|setTimeout|clearTimeout|setInterval|publish\(|options[?.[]|meta\.state|getClusterAttributeValue|saveClusterAttributeKeyValue|Date\b|Math\.random/;

type Answer = {action?: string; keys: Set<string>; other: boolean};

/** The definition as zhc's converters get it (`multiEndpoint`, `endpoint`). */
function model(ctx: Ctx): any {
    const names = ctx.endpointNames;
    const meta = {...(ctx.d.meta || {})};
    // m.deviceEndpoints sets both.
    if (Object.keys(names).length && !ctx.d.endpoint) meta.multiEndpoint = true;
    return {...ctx.d, meta, endpoint: ctx.d.endpoint ?? (Object.keys(names).length ? () => names : undefined)};
}

let tsn = 0;
/** What `conv` answers to a report of `value` from endpoint `ep`. */
function ask(ctx: Ctx, m: any, conv: any, type: string, ep: number, value: any, only?: string): Answer {
    const keys = new Set<string>();
    const touch = (k: any) => {
        if (typeof k === 'string') keys.add(k);
        return typeof k === 'string' && (only === undefined || k === only);
    };
    const data = new Proxy({}, {
        get: (_t, k) => (touch(k) ? value : undefined),
        has: (_t, k) => touch(k),
        getOwnPropertyDescriptor: (_t, k) => (touch(k) ? {value, configurable: true, enumerable: true, writable: true} : undefined),
        ownKeys: () => {
            keys.add('*');
            return only === undefined ? [] : [only];
        },
    });
    const modelID = ctx.d.zigbeeModel?.[0] ?? ctx.d.fingerprint?.[0]?.modelID;
    const device: any = {ieeeAddr: '0x1', modelID, manufacturerName: ctx.d.fingerprint?.[0]?.manufacturerName, endpoints: []};
    const endpoint = {ID: ep, deviceIeeeAddress: '0x1', getDevice: () => device};
    device.endpoints.push(endpoint);
    device.getEndpoint = () => endpoint;
    const msg = {type, cluster: conv.cluster, data, endpoint, device, groupID: 0, linkquality: 0, meta: {zclTransactionSequenceNumber: ++tsn & 0xff}};
    let r: any;
    try {
        r = conv.convert(m, msg, () => untr('publishes'), {}, {device, state: {}, logger: undefined});
    } catch {
        r = undefined; // zhc logs it: no action
    }
    const out = Object.entries(r || {}).filter(([, v]) => v !== undefined);
    return {action: typeof r?.action === 'string' ? r.action : undefined, keys, other: out.some(([k]) => k !== 'action')};
}

/**
 * The `attr` triggers of a zhc converter that maps the value of one reported
 * attribute (and the endpoint) to an action. The converter is code, so it is
 * asked: the values of the attribute's type from every endpoint, and the
 * answers are the lookup. Refused unless it reads that attribute only and its
 * code keeps nothing between messages.
 */
export function reportedActions(ctx: Ctx, conv: any, as: {type: string; attr?: string} = {type: 'attributeReport'}): {events: string[]; triggers: any[]} {
    const code = Function.prototype.toString.call(conv.convert);
    if (IMPURE.test(code)) untr('the action depends on more than the reported value');
    const m = model(ctx);
    const exposed = new Set(ctx.exposes.filter((x) => x.expose?.name === 'action').flatMap((x) => (x.expose.values ?? []).map(String)));
    const read = ask(ctx, m, conv, as.type, 1, 1).keys;
    if (read.size !== 1 || read.has('*')) untr('the action is not a lookup of one reported attribute');
    const [key] = read;
    const ref = ctx.zcl.attr(conv.cluster, as.attr ?? (/^\d+$/.test(key) ? Number(key) : key), ctx.customClusters);
    if (!ref) untr(`attribute ${key} of cluster ${conv.cluster} unknown`);
    // An attribute zhc does not know by name has no type: the values of a u8.
    const width = ref.type ? WIDTH[ref.type] : 256;
    if (!width) untr(`the action is not a lookup of an integer (${ref.type})`);
    const eps = new Set([...Object.values(ctx.endpointNames), ...Array.from({length: 16}, (_, i) => i + 1), 41, 42, 43, 51, 52, 53, 61]);
    // Of 16 bits the first 4096 values and the last 256.
    const values = Array.from({length: width}, (_, v) => v).filter((v) => v < 4096 || v >= width - 256);
    const byEp = new Map<number, Map<number, string>>();
    // Most values are none of a lookup's, for which zhc throws.
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 0;
    try {
        for (const ep of eps) {
            const map = new Map<number, string>();
            for (const v of values) {
                const a = ask(ctx, m, conv, as.type, ep, v, key);
                if (a.other) untr('the converter gives more than the action');
                if (a.keys.size > 1) untr('the action is not a lookup of one reported attribute');
                if (a.action !== undefined) map.set(v, a.action);
            }
            if ([...map.values()].some((a) => exposed.has(a))) byEp.set(ep, map);
        }
    } finally {
        Error.stackTraceLimit = limit;
    }
    if (!byEp.size) untr('no value gives an action zhc lists');
    const lookup = (map: Map<number, string>) => {
        // An action for every other value: the lookup's default.
        const count = new Map<string, number>();
        for (const a of map.values()) count.set(a, (count.get(a) ?? 0) + 1);
        const [most, n] = [...count].sort((a, b) => b[1] - a[1])[0];
        const dflt = n > values.length / 2 && width > 2 && exposed.has(most) ? most : undefined;
        if (dflt !== undefined && map.size !== values.length) untr('an action for most values, none for some');
        // An action zhc does not list is no event of the entity: the hub
        // drops it. It is named only where the default would stand for it.
        const items = [...map].filter(([, a]) => a !== dflt && (dflt !== undefined || exposed.has(a))).map(([v, a]) => `${v}: ${str(a)}`);
        if (items.length > 64) untr('the action is not a short lookup');
        // A boolean attribute is true or false in an expression.
        if (ref.type === 'bool') {
            const of = (v: number) => (exposed.has(map.get(v) ?? '') ? str(map.get(v)!) : 'null');
            return `x ? ${of(1)} : ${of(0)}`;
        }
        return items.length ? `lookup(x, {${items.join(', ')}}${dflt !== undefined ? `, ${str(dflt)}` : ''})` : str(dflt!);
    };
    const texts = new Map([...byEp].map(([ep, map]) => [ep, lookup(map)]));
    const attr = {cluster: ref.cluster, attr: ref.attr};
    const same = byEp.size === eps.size && new Set(texts.values()).size === 1;
    const triggers = same
        ? [{attr, event: [...texts.values()][0]}]
        : [...texts].sort((a, b) => a[0] - b[0]).map(([ep, event]) => ({attr: {ep, ...attr}, event}));
    if (ctx.withoutAttr) untr(HELD_BACK);
    const events = [...exposed].filter((a) => [...byEp.values()].some((map) => [...map.values()].includes(a)));
    return {events, triggers};
}

/** m.actionEnumLookup: a lookup of one reported attribute, by its arguments. */
export const actionEnumLookup: ExtTranslator = (ctx, call, ext) => {
    const a = call.args[0] || {};
    checkArgs(call.fn, a, ['actionLookup', 'attribute', 'cluster', 'endpointNames', 'buttonLookup', 'extraActions']);
    ctx.epsFor(a.endpointNames);
    const convs = [].concat(ext.fromZigbee || []);
    if (convs.length !== 1) untr(`${call.fn}: more than one converter`);
    const {events, triggers} = reportedActions(ctx, convs[0]);
    addEvents(ctx, events, triggers, true);
};

/** zhc's converters whose action is the command itself: command -> event. */
const COMMAND_ACTIONS = new Set(['fz.ewelink_action', 'ewelink.modernExtend.ewelinkAction']);

function commandActions(ctx: Ctx, conv: any) {
    const events: string[] = [];
    const triggers = [].concat(conv.type).map((type: string) => {
        const name = type.replace(/^command/, '');
        const c = ctx.zcl.command(conv.cluster, name[0].toLowerCase() + name.slice(1), ctx.customClusters);
        const a = ask(ctx, model(ctx), conv, type, 1, 1);
        if (!c || !a.action || a.keys.size || a.other) untr(`${type}: the action is not the command alone`);
        events.push(a.action!);
        return cmd(c!.cluster, c!.id, str(a.action!));
    });
    return {events, triggers};
}

/** Translates a zhc converter that is a definition's button events; false:
 * it is none of the known shapes. Throws `Untranslatable` with the reason. */
export function translateAction(ctx: Ctx, conv: any, name?: string): boolean {
    const types: string[] = [].concat(conv.type ?? []);
    if (name && COMMAND_ACTIONS.has(name)) {
        const {events, triggers} = commandActions(ctx, conv);
        addEvents(ctx, events, triggers, true);
        return true;
    }
    if (name === 'fz.command_status_change_notification_action' && !ctx.withoutAttr) {
        // An IAS zone button. The hub takes the notification as a report of
        // ZoneStatus, which zhc's converter calls `zonestatus`.
        const {events, triggers} = reportedActions(ctx, conv, {type: types[0], attr: 'zoneStatus'});
        addEvents(ctx, events, triggers, true);
        return true;
    }
    if (name || !types.includes('attributeReport') || !/\baction\b/.test(Function.prototype.toString.call(conv.convert))) return false;
    const {events, triggers} = reportedActions(ctx, conv);
    addEvents(ctx, events, triggers, true);
    return true;
}

const HELD_BACK = 'needs the hub feature trigger.attr; hubs without it would lose the rest of the definition';

/** Whether the definition has `attr` triggers. */
export const usesAttr = (doc: any): boolean => (doc.entities ?? []).some((e: any) => (e.triggers ?? []).some((t: any) => t.attr));

/** What the definition gives besides its events (battery reporting) came
 * with them: no older hub ever had it. */
const NOTHING_TO_LOSE = new Set(['SNZB-01-KF']);

/**
 * What a hub without the feature `trigger.attr` (before 0.7.11), which skips a
 * definition with `attr` triggers, would lose of `doc`, the same definition
 * without them: entities, changes to the generic ones, or the endpoint names
 * of a key the device has on several endpoints. The hub does not read
 * `device.ota`, and a bind or read serves only what the definition shows.
 */
export function lostWithout(ctx: Ctx, doc: any): string[] {
    if (NOTHING_TO_LOSE.has(ctx.d.model)) return [];
    const lost: string[] = [...(doc.entities ?? []).map((e: any) => e.key)];
    for (const k of ['generic', 'tuya', 'templates', 'ignore']) if (doc[k]) lost.push(k);
    for (const k of Object.keys(doc.device ?? {})) if (k !== 'ota') lost.push(`device.${k}`);
    if (doc.endpoints && ctx.exposes.some(({expose: e}) => e?.endpoint || e?.features?.some((f: any) => f.endpoint))) lost.push('endpoints');
    return lost;
}

export const EVENT_EXT: Record<string, ExtTranslator> = {
    'm.actionEnumLookup': actionEnumLookup,
    'ewelink.modernExtend.ewelinkAction': (ctx, _call, ext) => {
        translateAction(ctx, ext.fromZigbee[0], 'ewelink.modernExtend.ewelinkAction');
    },
};
