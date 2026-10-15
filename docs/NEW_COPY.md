# NEW_COPY — strings not in the demo (Task 1.8)

Every value below lives in `NEW_STRINGS` in `lib/copy.ts`.
Demo copy lives in `DEMO_STRINGS` and occurs verbatim in `reference/pila-demo.html`.
No value below occurs in the demo (checked by `tests/copy-parity.test.ts`).

| key | text | where used |
| --- | --- | --- |
| joinClosedTitle | Sarado na ang lobby | joinErrorCard('closed').title — lobby closed after host closes it (D24) |
| joinClosedBody | Nagsimula na ang laro. Hintayin ang susunod na game. | joinErrorCard('closed').body — lobby closed explainer |
| joinDupNickTitle | May kapareho nang nickname | joinErrorCard('dup_nick').title — duplicate nickname (D24) |
| joinDupNickBody | Pumili ng ibang nickname na walang kapareho. | joinErrorCard('dup_nick').body |
| joinNoRoomTitle | Walang ganitong room code | joinErrorCard('no_room').title — bad room code |
| joinNoRoomBody | Tingnan ang room code sa screen ng host at subukang muli. | joinErrorCard('no_room').body |
| joinBadNickTitle | Bawal ang nickname na ito | joinErrorCard('bad_nick').title — empty/illegal nickname (D24) |
| joinBadNickBody | Gumamit ng 1 hanggang 12 na letra o numero. | joinErrorCard('bad_nick').body |
| joinNetworkTitle | Hindi makakonekta sa room | joinErrorCard('network').title — RPC/network failure |
| joinNetworkBody | Tingnan ang internet mo at subukang muli. | joinErrorCard('network').body |
| syncButton | I-sync ang screen ko | player manual resync button (late sub / missed broadcast, D22) |
| rootJoinTitle | Sumali bilang player | root page — join as player |
| rootHostTitle | Buksan ang host screen | root page — open host |
| rootHint | Pumili kung player o host ka para magsimula. | root page hint |
| hostRemindBreakout | Paalala ng host: buksan ang breakout room ng bawat grupo para sa boses. | host reminders (D24) |
| hostRemindChat | Paalala ng host: ang chat ay bubukas lang sa usapan at sa puzzle. | host reminders (D24) |
