import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as AppMenu from 'resource:///org/gnome/shell/ui/appMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const decoder = new TextDecoder();
const selfPid = () => Number(readFile('/proc/self/stat')?.split(' ')[0]);

function readFile(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? decoder.decode(bytes) : null;
    } catch (_e) {
        return null;
    }
}

// systemd user unit (e.g. "app-gnome-firefox-1234.scope") a pid lives in,
// only if it is a per-application scope/service. Never the session itself.
function appUnitOf(pid) {
    const cg = readFile(`/proc/${pid}/cgroup`);
    if (!cg)
        return null;
    const path = cg.trim().split('\n').pop().split(':').pop();
    const unit = path.split('/').pop();
    if (/^(app-|snap\.).+\.(scope|service)$/.test(unit) &&
        path.includes('/user@') && path.includes('/app.slice/'))
        return unit;
    return null;
}

// pid plus all descendants, via /proc
function processTree(rootPids) {
    const children = new Map();
    const dir = Gio.File.new_for_path('/proc');
    const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    let info;
    while ((info = en.next_file(null))) {
        const name = info.get_name();
        if (!/^\d+$/.test(name))
            continue;
        const stat = readFile(`/proc/${name}/stat`);
        if (!stat)
            continue;
        const ppid = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1];
        if (!children.has(ppid))
            children.set(ppid, []);
        children.get(ppid).push(name);
    }
    const out = new Set();
    const stack = rootPids.map(String);
    while (stack.length) {
        const p = stack.pop();
        if (out.has(p))
            continue;
        out.add(p);
        stack.push(...(children.get(p) ?? []));
    }
    return [...out];
}

function run(argv) {
    try {
        Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
    } catch (e) {
        console.error(`killtask: ${argv.join(' ')}: ${e.message}`);
    }
}

function killApp(app) {
    const pids = app.get_pids().filter(p => p > 1 && p !== selfPid());
    if (pids.length === 0)
        return;

    // Snapshot the process tree first (helpers may sit in sibling scopes).
    const tree = processTree(pids).filter(p => Number(p) !== selfPid());

    const units = new Set();
    for (const pid of pids) {
        const unit = appUnitOf(pid);
        if (unit)
            units.add(unit);
    }

    // Whole app cgroup: catches every helper/renderer/child process.
    for (const unit of units)
        run(['systemctl', '--user', 'kill', '--signal=SIGKILL', unit]);

    // Plus the pid tree, for apps without their own scope / sibling scopes.
    if (tree.length)
        run(['kill', '-KILL', ...tree]);
}

export default class KillTaskExtension extends Extension {
    enable() {
        const proto = PopupMenu.PopupMenu.prototype;
        this._hadOwnOpen = Object.prototype.hasOwnProperty.call(proto, 'open');
        this._origOpen = proto.open;
        const ext = this;

        // Covers both GNOME's AppMenu and Ubuntu Dock's own DockAppIconMenu
        // (the dock rebuilds its menu on every popup, then calls open()).
        proto.open = function (...args) {
            try {
                ext._ensureItem(this);
            } catch (e) {
                console.error(`killtask: ${e.stack ?? e}`);
            }
            return ext._origOpen.call(this, ...args);
        };
        this._menus = new Set();
    }

    _appOf(menu) {
        if (menu instanceof AppMenu.AppMenu)
            return menu._app;
        if (menu.actor?.has_style_class_name('dock-app-menu'))
            return menu.sourceActor?.app;
        return null;
    }

    _ensureItem(menu) {
        const app = this._appOf(menu);
        if (!app)
            return;

        let item = menu._killTaskItem;
        if (!item || !menu._getMenuItems().includes(item)) {
            item = new PopupMenu.PopupMenuItem('Kill Task');
            item.connect('activate', () => {
                const a = this._appOf(menu);
                if (a)
                    killApp(a);
            });
            menu._killTaskItem = item;

            const quit = menu._quitMenuItem ?? menu._quitItem;
            const idx = quit ? menu._getMenuItems().indexOf(quit) : -1;
            if (idx >= 0)
                menu.addMenuItem(item, idx + 1);
            else
                menu.addMenuItem(item);

            if (!this._menus.has(menu)) {
                this._menus.add(menu);
                menu.connect('destroy', () => this._menus?.delete(menu));
            }
        }
        item.visible = app.get_pids().length > 0;
    }

    disable() {
        const proto = PopupMenu.PopupMenu.prototype;
        if (this._hadOwnOpen)
            proto.open = this._origOpen;
        else
            delete proto.open;
        this._origOpen = null;
        for (const menu of this._menus ?? []) {
            menu._killTaskItem?.destroy();
            delete menu._killTaskItem;
        }
        this._menus = null;
    }
}
