"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.providerMode = exports.messageIdFor = void 0;
exports.sendViaSandbox = sendViaSandbox;
const node_crypto_1 = require("node:crypto");
const nodemailer_1 = __importDefault(require("nodemailer"));
/** Deterministic Message-ID per idempotency key: the same logical message always has the same id. */
const messageIdFor = (key) => `<${(0, node_crypto_1.createHash)("sha256").update(key).digest("hex").slice(0, 32)}@peoplecore.test>`;
exports.messageIdFor = messageIdFor;
/** Mode is explicit: `smtp-sandbox` when SMTP_HOST is set (a local catch-all SMTP sandbox such as Mailpit that NEVER relays), otherwise `mock`. */
const providerMode = () => (process.env.SMTP_HOST ? "smtp-sandbox" : "mock");
exports.providerMode = providerMode;
/**
 * Real SMTP protocol + ICS calendar invitations against a SANDBOX server. Only synthetic *@peoplecore.test recipients are accepted
 * (anything else is refused), so no real employee address can ever be mailed. Idempotent: before sending, the sandbox's REST API
 * is asked whether a message with this Message-ID already exists (covers crash-after-send replays).
 */
async function sendViaSandbox(m) {
    if (!/@peoplecore\.test$/i.test(m.recipient))
        throw new Error("sandbox refuses non-synthetic recipient");
    const id = (0, exports.messageIdFor)(m.idempotencyKey);
    const api = process.env.SMTP_SANDBOX_API;
    if (api) {
        const r = await fetch(`${api}/api/v1/search?query=${encodeURIComponent(`message-id:${id.slice(1, -1)}`)}`, { signal: AbortSignal.timeout(5000) });
        if (r.ok && (await r.json()).messages_count)
            return { providerRef: id };
    }
    const t = nodemailer_1.default.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 1025), secure: process.env.SMTP_SECURE === "true", ignoreTLS: !process.env.SMTP_USER, ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}), connectionTimeout: 5000, socketTimeout: 10_000 });
    const base = { from: "PeopleCore Sandbox <noreply@peoplecore.test>", to: m.recipient, subject: m.subject, text: m.body, messageId: id, headers: { "X-Idempotency-Key": (0, node_crypto_1.createHash)("sha256").update(m.idempotencyKey).digest("hex"), "X-PeopleCore-Sandbox": "synthetic" } };
    if (m.kind === "calendar") {
        const uid = id.slice(1, -1);
        const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//PeopleCore Sandbox//EN", "METHOD:REQUEST", "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, "")}`, `SUMMARY:${m.subject.replace(/[\r\n]/g, " ")}`, `DESCRIPTION:${m.body.replace(/[\r\n]+/g, " ")}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
        await t.sendMail({ ...base, icalEvent: { method: "REQUEST", content: ics } });
    }
    else
        await t.sendMail(base);
    return { providerRef: id };
}
