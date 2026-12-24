/**
 * A mail server small enough to read: just what reading a mailbox takes.
 *
 * The real imapflow talks to it over a real socket, so what is tested is what
 * goes over the wire (which folders are opened and how, what is fetched for
 * whom), not a guess at how the library behaves. No mailbox of anybody's is
 * needed to test the one thing that must not go wrong in somebody's mailbox.
 */
import net from "node:net";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const imapDate = (d) =>
  `${String(d.getUTCDate()).padStart(2, "0")}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`;
const q = (s) => (s == null ? "NIL" : `"${String(s).replace(/(["\\])/g, "\\$1")}"`);

const people = (list) => (Array.isArray(list) ? list : [list]).filter(Boolean).map((who) => {
  const m = /^\s*(?:"?([^"<]*?)"?\s*<)?([^<>@\s]+)@([^<>\s]+?)>?\s*$/.exec(who);
  return { name: m[1]?.trim() || null, box: m[2], host: m[3] };
});
const addresses = (list) => {
  const all = people(list);
  return all.length ? `(${all.map((p) => `(${q(p.name)} NIL ${q(p.box)} ${q(p.host)})`).join("")})` : "NIL";
};

/** A message as it is kept: { from, to, at, subject, text, headers, id (null = the header is missing) }. */
function raw(mail) {
  const lines = [
    `From: ${mail.from}`,
    `To: ${(Array.isArray(mail.to) ? mail.to : [mail.to]).join(", ")}`,
    `Subject: ${mail.subject ?? "Hello"}`,
    `Date: ${new Date(mail.at).toUTCString().replace("GMT", "+0000")}`,
    ...(mail.id === null ? [] : [`Message-ID: ${mail.id}`]),
    ...Object.entries(mail.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
    "Content-Type: text/plain; charset=utf-8",
    "",
    mail.text ?? "Hello there.",
  ];
  return lines.join("\r\n");
}

const inSet = (set, uid, last) =>
  set.split(",").some((part) => {
    const [a, b = a] = part.split(":").map((n) => (n === "*" ? last : Number(n)));
    return uid >= Math.min(a, b) && uid <= Math.max(a, b);
  });

/**
 * folders: { INBOX: [mail, ...], Sent: [...] }, each mail given a uid in turn
 * unless it has one. `server.log` holds every command received, in order.
 */
export async function startMailServer({ folders, password = "right", special = { Sent: "\\Sent", Trash: "\\Trash", Junk: "\\Junk", Drafts: "\\Drafts" } }) {
  const boxes = {};
  const deliver = (folder, mail) => {
    const box = (boxes[folder] ??= { validity: 7, next: 1, mails: [] });
    const uid = mail.uid ?? box.next;
    box.next = Math.max(box.next, uid + 1);
    box.mails.push({ id: `<${folder}-${uid}@test>`.toLowerCase(), ...mail, uid });
  };
  for (const [folder, mails] of Object.entries(folders)) {
    boxes[folder] = { validity: 7, next: 1, mails: [] };
    mails.forEach((mail) => deliver(folder, mail));
  }

  const state = { log: [], refuseSearch: false, hangUpAfterFetches: Infinity };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    let selected = null;
    let waiting = "";
    const say = (text) => socket.write(`${text}\r\n`);
    say("* OK [CAPABILITY IMAP4rev1 SPECIAL-USE] ready");

    const answer = (line) => {
      const [, tag, rest] = /^(\S+) (.*)$/.exec(line) ?? [];
      if (!tag) return;
      const command = rest.replace(/^UID /, "UID_").split(" ")[0].toUpperCase();
      state.log.push(command === "LOGIN" ? "LOGIN" : rest);
      const ok = (words = "done") => say(`${tag} OK ${words}`);

      if (command === "CAPABILITY") {
        say("* CAPABILITY IMAP4rev1 SPECIAL-USE");
        return ok();
      }
      if (command === "LOGIN") {
        const said = /^LOGIN (?:"[^"]*"|\S+) (?:"([^"]*)"|(\S+))$/.exec(rest);
        return (said?.[1] ?? said?.[2]) === password ? ok("logged in") : say(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)`);
      }
      if (command === "LIST") {
        // An empty name asks what separates folders, not for the folders.
        if (/ ""$/.test(rest)) {
          say(`* LIST (\\Noselect) "/" ""`);
          return ok();
        }
        for (const name of Object.keys(boxes)) say(`* LIST (\\HasNoChildren${special[name] ? ` ${special[name]}` : ""}) "/" ${q(name)}`);
        return ok();
      }
      if (command === "SELECT" || command === "EXAMINE") {
        const name = rest.slice(command.length + 1).replace(/^"|"$/g, "").split(" ")[0];
        selected = boxes[name] ?? null;
        if (!selected) return say(`${tag} NO no such folder`);
        say(`* ${selected.mails.length} EXISTS`);
        say("* 0 RECENT");
        say("* FLAGS (\\Seen \\Deleted)");
        say(`* OK [UIDVALIDITY ${selected.validity}] ok`);
        say(`* OK [UIDNEXT ${selected.next}] ok`);
        return ok(command === "EXAMINE" ? "[READ-ONLY] opened" : "[READ-WRITE] opened");
      }
      if (command === "UID_SEARCH") {
        if (state.refuseSearch) return say(`${tag} NO search is off today`);
        const last = Math.max(0, ...selected.mails.map((m) => m.uid));
        const set = /\bUID ([\d:*,]+)/.exec(rest.slice(4))?.[1];
        const since = /\bSINCE "?(\d+)-(\w+)-(\d+)"?/.exec(rest);
        const from = since ? Date.UTC(Number(since[3]), MONTHS.indexOf(since[2]), Number(since[1])) : -Infinity;
        const found = selected.mails.filter((m) => (!set || inSet(set, m.uid, last)) && Date.parse(m.at) >= from);
        say(`* SEARCH ${found.map((m) => m.uid).join(" ")}`.trimEnd());
        return ok();
      }
      if (command === "UID_FETCH") {
        const set = /^UID FETCH ([\d:*,]+)/i.exec(rest)[1];
        const last = Math.max(0, ...selected.mails.map((m) => m.uid));
        selected.mails.forEach((mail, i) => {
          if (!inSet(set, mail.uid, last)) return;
          if (state.hangUpAfterFetches-- <= 0) return socket.destroy();
          const text = raw(mail);
          const parts = [`UID ${mail.uid}`, `INTERNALDATE "${imapDate(new Date(mail.arrived ?? mail.at))}"`];
          if (/ENVELOPE/.test(rest)) {
            parts.push(
              `ENVELOPE (${q(new Date(mail.at).toUTCString())} ${q(mail.subject ?? "Hello")} ${addresses(mail.from)} ${addresses(mail.from)} ${addresses(mail.from)} ${addresses(mail.to)} NIL NIL NIL ${q(mail.id)})`
            );
          }
          const literal = (name, value) => parts.push(`${name} {${Buffer.byteLength(value)}}\r\n${value}`);
          const fields = /BODY\.PEEK\[HEADER\.FIELDS \(([^)]*)\)\]/i.exec(rest);
          if (fields) {
            const wanted = fields[1].replace(/"/g, "").toLowerCase().split(" ");
            const kept = Object.entries(mail.headers ?? {}).filter(([k]) => wanted.includes(k.toLowerCase()));
            literal(`BODY[HEADER.FIELDS (${fields[1]})]`, `${kept.map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`);
          }
          const whole = /BODY\.PEEK\[\](?:<0\.(\d+)>)?/i.exec(rest);
          if (whole) literal(whole[1] ? "BODY[]<0>" : "BODY[]", text.slice(0, whole[1] ? Number(whole[1]) : undefined));
          say(`* ${i + 1} FETCH (${parts.join(" ")})`);
        });
        return ok();
      }
      if (command === "LOGOUT") {
        say("* BYE");
        ok();
        return socket.end();
      }
      return ok();
    };

    socket.on("data", (chunk) => {
      waiting += chunk.toString("utf8");
      for (let end = waiting.indexOf("\r\n"); end >= 0; end = waiting.indexOf("\r\n")) {
        const line = waiting.slice(0, end);
        waiting = waiting.slice(end + 2);
        answer(line);
      }
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));

  return Object.assign(state, {
    port: server.address().port,
    boxes,
    deliver,
    stop: () =>
      new Promise((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(done);
      }),
  });
}

/**
 * The real ImapFlow, sent to the small server without encryption. Give it to
 * `mock.module("imapflow", { namedExports: { ImapFlow: ... } })`.
 */
export function towards(ImapFlow, port) {
  return class extends ImapFlow {
    constructor(options) {
      super({ ...options, host: "127.0.0.1", port: typeof port === "function" ? port() : port, secure: false, doSTARTTLS: false });
    }
  };
}
