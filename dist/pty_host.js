"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.PtyHost = void 0;
exports.resolveBin = resolveBin;
/* Owns the agy child process: spawn, write, resize, graceful terminate.
 * Emits output/exit events to the application; it never interprets content.
 */
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const pty = __importStar(require("node-pty"));
/** Find an executable like the shell would. Null if it isn't there. */
function resolveBin(bin, env = process.env) {
    const isWin = process.platform === "win32";
    const exts = isWin ? (env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").concat([""]) : [""];
    const ok = (p) => {
        try {
            const st = fs.statSync(p);
            if (!st.isFile())
                return false;
            if (!isWin)
                fs.accessSync(p, fs.constants.X_OK);
            return true;
        }
        catch {
            return false;
        }
    };
    if (bin.includes("/") || (isWin && bin.includes("\\"))) {
        for (const e of exts)
            if (ok(bin + e))
                return bin + e;
        return null;
    }
    for (const dir of (env.PATH ?? "").split(path.delimiter)) {
        if (!dir)
            continue;
        for (const e of exts) {
            const p = path.join(dir, bin + e);
            if (ok(p))
                return p;
        }
    }
    return null;
}
class PtyHost {
    bin;
    baseArgs;
    cwd;
    events;
    child = null;
    expectExit = false;
    /** Exit waiters for children we are terminating, keyed by child. */
    exitWaiters = new Map();
    constructor(bin, baseArgs, cwd, events) {
        this.bin = bin;
        this.baseArgs = baseArgs;
        this.cwd = cwd;
        this.events = events;
    }
    get alive() {
        return this.child !== null;
    }
    spawn(extraArgs, cols, rows) {
        if (this.child)
            throw new Error("pty already running");
        this.expectExit = false;
        this.child = pty.spawn(this.bin, [...this.baseArgs, ...extraArgs], {
            name: "xterm-256color",
            cols,
            rows,
            cwd: this.cwd,
            env: process.env,
        });
        const child = this.child;
        child.onData((d) => {
            // Ignore late output from a child we already let go of.
            if (this.child === child)
                this.events.onData(d);
        });
        child.onExit(({ exitCode }) => {
            const waiter = this.exitWaiters.get(child);
            if (waiter) {
                // A child we terminated on purpose: never report it as agy exiting,
                // and never clobber a replacement child that may already be running.
                this.exitWaiters.delete(child);
                waiter();
                return;
            }
            if (this.child !== child)
                return;
            this.child = null;
            this.events.onExit(exitCode);
        });
    }
    write(data) {
        if (this.child)
            this.child.write(data);
    }
    resize(cols, rows) {
        if (this.child) {
            try {
                this.child.resize(cols, rows);
            }
            catch {
                /* ignore */
            }
        }
    }
    /** SIGTERM, wait for the exit, then SIGKILL. Marks the exit as expected. */
    async terminate() {
        const child = this.child;
        this.child = null;
        if (!child)
            return;
        this.expectExit = true;
        await new Promise((resolve) => {
            let done = false;
            let force;
            let giveUp;
            const finish = () => {
                if (done)
                    return;
                done = true;
                this.exitWaiters.delete(child);
                if (force)
                    clearTimeout(force);
                if (giveUp)
                    clearTimeout(giveUp);
                resolve();
            };
            this.exitWaiters.set(child, finish);
            try {
                child.kill("SIGTERM");
            }
            catch {
                /* already gone */
            }
            force = setTimeout(() => {
                try {
                    child.kill("SIGKILL");
                }
                catch {
                    /* gone */
                }
                giveUp = setTimeout(finish, 1000);
            }, 2500);
        });
    }
    /** Was the most recent exit one we initiated? */
    get expectedExit() {
        return this.expectExit;
    }
    killNow() {
        if (this.child) {
            this.exitWaiters.set(this.child, () => undefined);
            try {
                this.child.kill("SIGKILL");
            }
            catch {
                /* ignore */
            }
            this.child = null;
        }
    }
}
exports.PtyHost = PtyHost;
