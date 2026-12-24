# Old history and sync: every connected account, all the way back

Owner, 24 Dec 2026: check the sync works for all staff connected accounts, and
make sure even old chat history shows in Nexus, also email, Facebook etc.

## What the live check found (24 Dec, read-only)

1. A chat shows its newest 50 messages and there is no way further back. 27
   chats hide 3,813 messages, 44% of everything stored.
2. Old WhatsApp chats are written as finished, "so they do not crowd your
   queue", but the reopen rule (090) fires for each old message. 70 of them sit
   open, 33 as "waiting".
3. The "chats" number of an import counts a chat once per delivery (173 shown,
   93 real).
4. A mailbox is read 3 days back, 40 newest, INBOX only. Mail from an outage is
   lost, old mail never comes, and an answer written in the mailbox itself never
   shows. A failure reads "Command failed".
5. Facebook and Instagram: only what the webhook delivers. Old chats, answers
   typed in the apps, and customers' names never come.
6. A person's line whose own key has expired cannot send, although the
   platform's key still works for it.

## Rules

- **Old is history, not work.** A message brought in from the past carries
  `raw_payload.history_context` on every channel (WhatsApp already does). It
  keeps its own time, never reopens a chat, is never scored, answered or
  announced. A chat made only of old messages is filed as finished; a new
  message reopens it.
- **Missed is not old.** Mail that arrived since the mailbox was last read (or
  in the 3 days before it was connected) is ordinary traffic, however late it
  is read.
- One message is stored once, by its own id, whichever way it came.
- Automated mail stays out, and so does Nexus's own report mail.
- Nothing is sent, moved, marked read or deleted in anybody's account.

## Pieces

1. **Migration 142**: the reopen rule skips history; chats holding only
   brought-in messages that nobody touched go back to finished;
   `social_connections.history` (jsonb) keeps how far a mailbox has been read.
   A different account on the same row starts afresh.
2. **All the way back**: `GET /conversations/:id/messages?before=<message id>`
   gives the 100 before it; the first page says `older`. "Show older messages"
   in the inbox and in the admin's chat reader. The list says when a business
   has more than 500 chats and loads the next 500. A finished chat is never
   "waiting".
3. **Mailboxes** (Gmail and IMAP): INBOX and Sent. New mail from where the last
   read stopped, nothing skipped. Then backwards to 180 days before connecting,
   newest first, for up to 45 seconds a sweep, until done. Sent mail is filed on
   the recipient's chat as the mailbox owner's. A staff member's own Gmail
   brings old mail only with people already on file; a business mailbox brings
   everybody's. The connect screens say exactly this.
4. **Facebook Page and Instagram**: every 15 minutes the Page's own list of
   chats is read (Meta gives the newest 20 messages of each). Old chats,
   answers typed in the apps, and names come in.
5. **WhatsApp**: the numbers shown are counted from the messages; a send refused
   because the line's own key expired is tried once with the platform's key.
   Old chats still need the person: once per connection, up to 180 days.
6. **Failures in words**: what happened and what to do.
