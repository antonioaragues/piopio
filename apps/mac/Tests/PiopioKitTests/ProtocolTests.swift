import Foundation
import Testing
@testable import PiopioKit

private func decode<T: Decodable>(_ json: String, as: T.Type = T.self) throws -> T {
    try JSONDecoder().decode(T.self, from: Data(json.utf8))
}

private let idleState = #"{"status":"idle","queue":[],"usage":{"inputTokens":0,"outputTokens":0,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":0}}"#

@Test func decodesTimelineItemsByKind() throws {
    let items: [TimelineItem] = try decode("""
    [{"kind":"user","id":"7","at":"2026-10-18T19:56:31Z","text":"hello"},
     {"kind":"assistant","id":"10","at":"2026-10-18T19:56:31Z","parts":[{"type":"thinking","text":"hm"},{"type":"text","text":"Echo"}],"status":"done","model":"faux/faux-1"},
     {"kind":"tool","id":"tool:c1","at":"2026-10-18T19:56:31Z","callId":"c1","tool":"bash","args":{"command":"ls"},"status":"done","output":"a\\nb","durationMs":12},
     {"kind":"system","id":"s1","at":"2026-10-18T19:56:31Z","level":"error","text":"boom"}]
    """)
    #expect(items.map(\.id) == ["7", "10", "tool:c1", "s1"])
    guard case .assistant(let a) = items[1] else { Issue.record("not assistant"); return }
    #expect(a.text == "Echo")
    guard case .tool(let t) = items[2] else { Issue.record("not tool"); return }
    #expect(t.args["command"]?.stringValue == "ls")
}

@Test func unknownEventTypesAreTolerated() throws {
    let n: SessionEventsNotification = try decode(#"{"subscriptionId":"s","seq":1,"events":[{"type":"item.future","x":1},{"type":"state","state":\#(idleState)}]}"#)
    #expect(n.events.count == 2)
    #expect(n.events[0] == .unknown("item.future"))
}

@Test func transcriptAppliesStreamingAndIdSwap() throws {
    let snapshot: Snapshot = try decode(#"{"ref":{"kind":"thread","id":"thr_1"},"items":[],"state":\#(idleState)}"#)
    var t = Transcript(snapshot: snapshot)
    let batch: SessionEventsNotification = try decode("""
    {"subscriptionId":"s","seq":1,"events":[
      {"type":"item.added","item":{"kind":"user","id":"7","at":"x","text":"hi"}},
      {"type":"item.added","item":{"kind":"assistant","id":"gen:1","at":"x","parts":[],"status":"streaming"}},
      {"type":"item.delta","itemId":"gen:1","partIndex":0,"partType":"text","textDelta":"Hel"},
      {"type":"item.delta","itemId":"gen:1","partIndex":0,"partType":"text","textDelta":"lo"},
      {"type":"item.replaced","oldId":"gen:1","item":{"kind":"assistant","id":"10","at":"x","parts":[{"type":"text","text":"Hello"}],"status":"done"}}
    ]}
    """)
    t.apply(Array(batch.events.prefix(4)))
    guard case .assistant(let streaming) = t.items[1] else { Issue.record("not assistant"); return }
    #expect(streaming.text == "Hello")
    t.apply(Array(batch.events.suffix(1)))
    #expect(t.items.map(\.id) == ["7", "10"])
}

@Test func lineFramerSplitsOnLFOnly() {
    var f = LineFramer()
    #expect(f.append(Data(#"{"a":"x\#u{2028}y"}"#.utf8)).isEmpty)
    let lines = f.append(Data("\r\n{\"b\":1}\n\n{\"c\"".utf8))
    #expect(lines.map { String(decoding: $0, as: UTF8.self) } == [#"{"a":"x\#u{2028}y"}"#, #"{"b":1}"#])
    #expect(f.append(Data(":2}\n".utf8)).map { String(decoding: $0, as: UTF8.self) } == [#"{"c":2}"#])
}

@Test func decodesProvidersAndSignInSteps() throws {
    let list = try decode(#"{"providers":[{"id":"openai","name":"ChatGPT","methods":[{"type":"oauth","label":"Sign in with ChatGPT","subscription":true}],"status":"connected","connectedWith":"oauth","billing":"ChatGPT subscription","featured":true,"models":44}]}"#, as: ProvidersListResult.self)
    #expect(list.providers[0].isConnected)
    #expect(list.providers[0].methods[0].type == .oauth)
    let note = try decode(#"{"loginId":"l1","provider":"github-copilot","event":{"type":"device_code","userCode":"ABCD-1234","verificationUri":"https://github.com/login/device"}}"#, as: ProviderAuthNotification.self)
    guard case .deviceCode(let userCode, _, _) = note.event else { Issue.record("not a device code: \(note.event)"); return }
    #expect(userCode == "ABCD-1234")
    let model = try decode(#"{"provider":"openai-api","id":"gpt-6-sol","name":"GPT-6 Sol","contextWindow":400000,"maxOutputTokens":128000,"pricing":{"input":2,"output":10,"cacheRead":0,"cacheWrite":0},"supports":{"vision":true,"reasoning":true},"providerName":"OpenAI API","billing":"OpenAI API billing"}"#, as: ModelInfo.self)
    #expect(model.billing == "OpenAI API billing")
}

@Test func utilityChoicesMatchTheEngine() throws {
    let base = #""chat":{"mcp":false},"aboutMe":{"enabled":false,"capture":false,"inThreads":true,"provider":"builtin"},"memory":{"providers":[]}"#
    #expect(try decode("{\(base)}", as: EngineSettings.self).models == nil)
    #expect(try decode(#"{"models":{"utility":"auto"},"# + base + "}", as: EngineSettings.self).models?.utility == .auto)
    #expect(try decode(#"{"models":{"utility":"on_device"},"# + base + "}", as: EngineSettings.self).models?.utility == .onDevice)
    #expect(try decode(#"{"models":{"utility":{"provider":"ollama","id":"llama4"}},"# + base + "}", as: EngineSettings.self).models?.utility == .model(ModelRef(provider: "ollama", id: "llama4")))
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    #expect(String(decoding: try encoder.encode(SettingsPatch(models: .init(utility: .auto))), as: UTF8.self) == #"{"models":{"utility":"auto"}}"#)
    #expect(String(decoding: try encoder.encode(SettingsPatch(models: .init(utility: .off))), as: UTF8.self) == #"{"models":{"utility":"off"}}"#)
}

@Test func coalescingJoinsOnlyBackToBackDeltasOfOnePart() {
    let events: [SessionEvent] = [
        .itemDelta(itemId: "a", partIndex: 0, partType: .thinking, textDelta: "h"),
        .itemDelta(itemId: "a", partIndex: 0, partType: .thinking, textDelta: "m"),
        .itemDelta(itemId: "a", partIndex: 1, partType: .text, textDelta: "Hel"),
        .itemDelta(itemId: "a", partIndex: 1, partType: .text, textDelta: "lo"),
        .itemRemoved("x"),
        .itemDelta(itemId: "a", partIndex: 1, partType: .text, textDelta: "!"),
        .itemDelta(itemId: "b", partIndex: 1, partType: .text, textDelta: "?"),
    ]
    #expect(SessionEvent.coalesced(events) == [
        .itemDelta(itemId: "a", partIndex: 0, partType: .thinking, textDelta: "hm"),
        .itemDelta(itemId: "a", partIndex: 1, partType: .text, textDelta: "Hello"),
        .itemRemoved("x"),
        .itemDelta(itemId: "a", partIndex: 1, partType: .text, textDelta: "!"),
        .itemDelta(itemId: "b", partIndex: 1, partType: .text, textDelta: "?"),
    ])
}

@Test func isoDatesParseWithAndWithoutFractions() throws {
    let whole = try #require(ISODate.parse("2026-11-18T10:00:00Z"))
    let precise = try #require(ISODate.parse("2026-11-18T10:00:00.250Z"))
    #expect(precise.timeIntervalSince(whole) == 0.25)
    #expect(ISODate.parse("2026-11-18T11:00:00+01:00") == whole)
    #expect(ISODate.parse("") == nil)
    #expect(ISODate.parse("yesterday") == nil)
}

@Test func decodesTheLibrary() throws {
    let list: LibraryList = try decode("""
    {"items":[
      {"id":"a1","kind":"data","name":"gas.csv","path":"/x/gas.csv","note":"Gas offers compared","at":"2026-11-22T10:44:00.000Z","by":"Piopio","how":"presented",
       "origin":{"ref":{"kind":"build","id":"s1"},"title":"Gas contract","project":"/x"},"size":8,"changedAt":"2026-11-22T10:45:00.000Z","pinned":true},
      {"id":"b2","kind":"visual","name":"Spending","at":"2026-11-22T09:12:00.000Z","by":"Rita","how":"visual",
       "origin":{"ref":{"kind":"agent","id":"a1","conversationId":"person:c1"},"title":"Rita"},"visual":{"callId":"c9"}},
      {"id":"c3","kind":"document","name":"gone.md","path":"/x/gone.md","at":"2026-11-20T09:00:00.000Z","by":"You","how":"added","missing":true}
    ],"pins":["a1"],"removed":[]}
    """)
    #expect(list.pins == ["a1"])
    #expect(list.items.map(\.id) == ["a1", "b2", "c3"])
    #expect(list.items[0].origin?.project == "/x" && list.items[0].pinned == true && list.items[0].size == 8)
    #expect(list.items[1].origin?.ref == ContainerRef(kind: .agent, id: "a1", conversationId: "person:c1"))
    #expect(list.items[1].visual?.callId == "c9" && list.items[1].path == nil)
    #expect(list.items[2].missing == true && list.items[2].origin == nil)
}

@Test func decodesAnAppWithACalendarSource() throws {
    // As the engine sends it (docs/spec/35 §16): one account answered, one failed and keeps its last events, dated.
    let result: AppResult = try decode("""
    {"app":{"path":"/p/apps/week.html","title":"This week","html":"<ul></ul>","allowed":true,"stale":["week"],
      "updatedAt":"2026-11-23T08:00:00.000Z","undo":{"label":"Green rows","at":"2026-11-23T08:05:00.000Z"},"conversation":"thr_1",
      "sources":[{"name":"week","kind":"calendar","file":"Calendar · this week","path":"","state":"failed",
        "error":"Google Calendar (me@gmail.com): The server said 503.","readAt":"2026-11-23T08:00:00.000Z",
        "accounts":[{"id":"google-calendar:me","label":"Google Calendar (me@gmail.com)","state":"failed","error":"The server said 503.","readAt":"2026-11-23T08:00:00.000Z","failedAt":"2026-11-23T09:00:00.000Z"},
                    {"id":"outlook:work","label":"Outlook (me@work.com)","state":"ok","readAt":"2026-11-23T09:00:00.000Z"}]},
        {"name":"expenses","kind":"file","file":"../data/expenses.csv","path":"/p/data/expenses.csv","state":"ok","columns":["amount"]}],
      "data":{"week":[{"title":"Dentist","start":"2026-11-24T09:00:00+01:00","end":"2026-11-24T10:00:00+01:00","allDay":false,"calendar":"Personal","account":"me@gmail.com"}],
              "expenses":[{"amount":12.5}]}}}
    """)
    let app = result.app
    #expect(app.sources.map(\.kind) == [.calendar, .file])
    #expect(app.sources[0].accounts?.map(\.state) == [.failed, .ok])
    #expect(app.sources[0].accounts?[0].failedAt == "2026-11-23T09:00:00.000Z")
    #expect(app.sources[1].accounts == nil && app.sources[1].columns == ["amount"])
    #expect(app.undo?.label == "Green rows" && app.conversation == "thr_1")
    guard case .array(let week)? = app.data["week"], case .object(let event)? = week.first else { Issue.record("no events"); return }
    #expect(event["title"] == .string("Dentist") && event["allDay"] == .bool(false))
}

/// docs/spec/39: a project's filtered network and its "host" rules, and the prompt that offers one.
@Test func decodesAFilteredProjectAndItsSiteRules() throws {
    let project: ProjectInfo = try decode("""
    {"id":"prj_1","path":"/p","name":"p","addedAt":"2026-11-23T10:00:00Z","piConfig":false,"approvalMode":"auto_edit","rules":[{"id":"rule_1","kind":"host","pattern":"api.example.com","createdAt":"2026-11-23T10:00:00Z"}],"trust":"undecided","needsTrust":false,"network":"filtered","lenses":["build"]}
    """)
    #expect(project.network == .filtered)
    #expect(project.rules.first?.kind == .host)
    let prompt: PendingPrompt = try decode(#"{"id":"prm_1","kind":"approval","title":"Let this project's commands reach example.com","tool":"network","detail":"example.com","rule":{"kind":"host","pattern":"example.com"},"at":"2026-11-23T10:00:00Z"}"#)
    #expect(prompt.rule?.kind == .host && prompt.sites == nil)
    let both: PendingPrompt = try decode(#"{"id":"prm_2","kind":"approval","title":"Run a command","tool":"bash","detail":"curl https://example.com","sites":["example.com"],"at":"2026-12-23T10:00:00Z"}"#)
    #expect(both.sites == ["example.com"])
    // From before: no field, open.
    let older: ProjectInfo = try decode(#"{"id":"prj_2","path":"/q","name":"q","addedAt":"x","piConfig":false,"approvalMode":"ask","rules":[],"trust":"trusted","needsTrust":false,"lenses":["build"]}"#)
    #expect(older.network == nil)
}

@Test func aTemporaryChatSaysHowManyHoursItHasLeft() throws {
    // docs/spec/14 M4: the sidebar's "23h" and the strip's "Deleted in 23 hours".
    let json = #"{"ref":{"kind":"thread","id":"t1"},"title":"Symptoms","createdAt":"2026-11-24T10:00:00.000Z","updatedAt":"2026-11-24T10:00:00.000Z","temporary":{"expiresAt":"2026-11-25T10:00:00.000Z"}}"#
    let s = try JSONDecoder().decode(SessionSummary.self, from: Data(json.utf8))
    let at = { (iso: String) in ISO8601DateFormatter().date(from: iso)! }
    #expect(s.hoursLeft(now: at("2026-11-24T10:30:00Z")) == 24)
    #expect(s.hoursLeft(now: at("2026-11-25T08:00:00Z")) == 2)
    #expect(s.hoursLeft(now: at("2026-11-25T09:59:00Z")) == 1)
    let normal = try JSONDecoder().decode(SessionSummary.self, from: Data(json.replacingOccurrences(of: #","temporary":{"expiresAt":"2026-11-25T10:00:00.000Z"}"#, with: "").utf8))
    #expect(normal.temporary == nil && normal.hoursLeft() == nil)
}
