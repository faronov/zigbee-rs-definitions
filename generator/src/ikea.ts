// zhc's IKEA remote extends (src/lib/ikea.ts) as command triggers of the
// definition's `action` event entity (./events.ts).
import type {Ctx} from './ctx';
import {checkArgs} from './ctx';
import {LEVEL, ON_OFF, SCENES, addEvents, cmd, str} from './events';
import type {ExtTranslator} from './modern';

const IKEA = 0x117c;

function add(ctx: Ctx, ext: any, events: string[], triggers: any[]) {
    ctx.claim(ext.exposes);
    return addEvents(ctx, events, triggers);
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

/** The cluster whose generic events an extend stands for. */
export const IKEA_CLUSTERS: Record<string, number> = {
    'ikea.tradfriCommandsOnOff': ON_OFF,
    'ikea.styrbarCommandOn': ON_OFF,
    'ikea.tradfriCommandsLevelCtrl': LEVEL,
    'ikea.ikeaMediaCommands': LEVEL,
    'ikea.ikeaArrowClick': SCENES,
    'ikea.ikeaBilresaDouble': SCENES,
};
