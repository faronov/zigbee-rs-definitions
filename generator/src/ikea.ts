// zhc's IKEA remote extends (src/lib/ikea.ts) as command triggers of one
// `action` event entity.
//
// A definition's `action` entity replaces the hub's generic one (same key and
// endpoint, spec 3.3), so it repeats the generic events (spec 5.4) of every
// cluster the definition handles: `on`, `brightness_step_up`, ... keep firing
// under the names they have without the definition, next to zhc's names for
// the commands the generic tier does not know.
import type {Ctx} from './ctx';
import {checkArgs} from './ctx';
import type {ExtTranslator} from './modern';

const IKEA = 0x117c;
const ON_OFF = 0x0006;
const LEVEL = 0x0008;
const SCENES = 0x0005;

interface Remote {
    events: string[];
    triggers: any[];
    /** Clusters whose generic events the remote has no button for. */
    without: Set<number>;
}

const cmd = (cluster: number, id: number, event: string, attrs?: Record<string, string>) => ({cmd: {cluster, id}, event, ...(attrs ? {attrs} : {})});
const str = (s: string) => JSON.stringify(s);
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
const COMMANDS: Record<string, number> = {'m.commandsOnOff': ON_OFF, 'm.commandsLevelCtrl': LEVEL, 'm.commandsScenes': SCENES};

const remotes = new WeakMap<Ctx, Remote>();

function add(ctx: Ctx, ext: any, events: string[], triggers: any[]) {
    const r = remotes.get(ctx) ?? {events: [], triggers: [], without: new Set<number>()};
    remotes.set(ctx, r);
    r.events.push(...events);
    r.triggers.push(...triggers);
    ctx.flags.add('generic');
    ctx.claim(ext.exposes);
    return r;
}

/** A Scenes command of IKEA's: `value` (u16) -> event. */
const scenes = (id: number, event: string, attrs?: Record<string, string>) => {
    const t: any = cmd(SCENES, id, event, attrs);
    t.cmd.mfr = IKEA;
    return t;
};

// The hub's generic events under their own names, not zhc's: a command fires
// one event, and automations use the names the hub has always given it.
const keepsGenericNames = (what: string): ExtTranslator => (ctx, call, ext) => {
    ctx.flags.add('generic');
    ctx.claim(ext.exposes);
    ctx.fail(call.fn, `${what} keep the generic event names`, ctx.callLoc(call));
};

const tradfriCommandsOnOff: ExtTranslator = (ctx, _call, ext) => {
    ctx.flags.add('generic'); // `toggle`, as the generic tier
    ctx.claim(ext.exposes);
};

// zhc drops the `on` a STYRBAR sends about 500 ms after the Scenes command
// 0x09 with value 0 that opens an arrow hold (zigbee-rs-hub#415): the
// `x-mute` of ikeaArrowClick's trigger.
const styrbarCommandOn: ExtTranslator = (ctx, _call, ext) => {
    ctx.flags.add('generic');
    ctx.claim(ext.exposes);
};

/** zhc's window (`styrbarCommandOn`), ms. zhc counts it from every 0x09, a
 * release too; only one with value 0 opens a hold, so that an On pressed
 * right after a release is kept (as in ZHA's quirk). */
const STRAY_ON_MS = 700;

const ikeaArrowClick: ExtTranslator = (ctx, call, ext) => {
    checkArgs(call.fn, call.args[0], ['styrbar', 'bind']);
    const events = ['click', 'hold', 'release'].flatMap((e) => [`arrow_left_${e}`, `arrow_right_${e}`]);
    const r = add(ctx, ext, events, [
        // Value 2 (sent when toggle is held) is no click.
        scenes(0x07, 'lookup(u16le(payload, 0), {256: "arrow_right_click", 257: "arrow_left_click"})'),
        scenes(0x08, 'lookup(u16le(payload, 0), {3328: "arrow_right_hold", 3329: "arrow_left_hold"})'),
        // Before the release: only the first trigger that fires is taken.
        ...(call.args[0]?.styrbar ? [{...scenes(0x09, 'null'), when: 'u16le(payload, 0) == 0', 'x-mute': {events: ['on'], ms: STRAY_ON_MS}}] : []),
        // The release names no arrow: it ends the hold before it. The value
        // is the hold's duration (ms).
        scenes(0x09, 'lookup(last, {"arrow_left_hold": "arrow_left_release", "arrow_right_hold": "arrow_right_release"})',
            {action_duration: 'u16le(payload, 0) / 1000'}),
    ]);
    // A STYRBAR recalls scene 0 of group 0 in the middle of an arrow hold and
    // has no button for a scene; zhc has no such action.
    if (call.args[0]?.styrbar) r.without.add(SCENES);
};

const ikeaBilresaDouble: ExtTranslator = (ctx, _call, ext) => {
    add(ctx, ext, ['off_double', 'on_double'], [scenes(0x07, 'lookup(u16le(payload, 0), {256: "on_double", 257: "off_double"})')]);
};

const ikeaDotsClick: ExtTranslator = (ctx, call, ext) => {
    const a = call.args[0] || {};
    checkArgs(call.fn, a, ['endpointNames', 'dotsPrefix']);
    const prefix = a.dotsPrefix ? 'dots_' : '';
    const actions: [number, string][] = [[0x01, 'initial_press'], [0x02, 'long_press'], [0x03, 'short_release'], [0x04, 'long_release'], [0x06, 'double_press']];
    const eps = ctx.epsFor(a.endpointNames);
    add(ctx, ext, a.endpointNames.flatMap((n: string) => actions.map(([, e]) => `${prefix}${n}_${e}`)), [
        ...eps.flatMap((ep, i) => actions.map(([id, e]) => ({cmd: {ep, cluster: 0xfc80, id, mfr: IKEA}, event: str(`${prefix}${a.endpointNames[i]}_${e}`)}))),
        // The first firmware (1.0.012): button and press in the payload of
        // one command. zhc reads the raw frame; the command ID is that of
        // ZHA's ShortcutV1Cluster (zha-device-handlers, zhaquirks/ikea).
        cmd(0xfc7f, 0x01, `${prefix ? `${str(prefix)} + ` : ''}str(payload[0]) + "_" + lookup(payload[1], {1: "initial_press", 2: "double_press", 3: "long_press"})`),
    ]);
};

export const IKEA_EXT: Record<string, ExtTranslator> = {
    'ikea.tradfriCommandsOnOff': tradfriCommandsOnOff,
    'ikea.tradfriCommandsLevelCtrl': keepsGenericNames('brightness and toggle_hold actions'),
    'ikea.ikeaMediaCommands': keepsGenericNames('volume and track actions'),
    'ikea.styrbarCommandOn': styrbarCommandOn,
    'ikea.ikeaArrowClick': ikeaArrowClick,
    'ikea.ikeaBilresaDouble': ikeaBilresaDouble,
    'ikea.ikeaDotsClick': ikeaDotsClick,
};

const CLUSTERS: Record<string, number> = {
    ...COMMANDS,
    'ikea.tradfriCommandsOnOff': ON_OFF,
    'ikea.styrbarCommandOn': ON_OFF,
    'ikea.tradfriCommandsLevelCtrl': LEVEL,
    'ikea.ikeaMediaCommands': LEVEL,
    'ikea.ikeaArrowClick': SCENES,
    'ikea.ikeaBilresaDouble': SCENES,
};

/** Adds the `action` entity of a definition with IKEA button events; `fns`:
 * the calls that built its extends. */
export function ikeaAction(ctx: Ctx, fns: string[]) {
    const r = remotes.get(ctx);
    if (!r) return;
    const used = new Set(fns.map((f) => CLUSTERS[f]));
    const generic = GENERIC.filter(([cluster]) => used.has(cluster) && !r.without.has(cluster));
    // The generic entity's endpoint, the remote's first (all have endpoint 1);
    // without it the hub would take that of the first trigger with one.
    const ep = r.triggers.some((t) => t.cmd.ep !== undefined) ? {ep: 1} : {};
    ctx.addEntity({
        key: 'action', platform: 'event', device_class: 'button', ...ep,
        event_types: [...generic.flatMap(([, events]) => events), ...r.events],
        triggers: [...generic.flatMap(([, , triggers]) => triggers), ...r.triggers],
    });
}
