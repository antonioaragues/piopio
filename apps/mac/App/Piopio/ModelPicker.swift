import PiopioKit
import PiopioTranscript
import SwiftUI

/// The thinking levels of the model in use, for the picker's Thinking row (the composer's, docs/design/model-picker A2).
struct ThinkingChoice {
    /// The levels the model offers, lowest first (`ModelInfo.thinking`).
    let levels: [String]
    /// The conversation's level; nil or "default" when the agent decides.
    let current: String?
    /// "Opus 5.5 in Claude Code": whose levels they are.
    let caption: String
    /// A coding agent has a default of its own, which Default goes back to.
    let allowsDefault: Bool
    let set: (String) -> Void
}

/// The model picker as a menu (docs/design/model-picker, option A with A2): your last three models, then one row per
/// provider and coding agent whose models open at its side, then Thinking, whose side menu lists the levels the model in
/// use offers. One line a row, as tall as what it holds. Typing searches every model at once (also "free", "vision",
/// "reasoning"). A side menu opens on hover after a beat, and moving diagonally toward it keeps it open. Clicking an
/// agent's row picks the model it shows; a provider's row only opens its models.
/// Keyboard: type to search, ↑↓ to move, → to open a row's side menu (← or esc to go back), ↩ to pick, ⌘↩ to pick and
/// make it the default for `role`, ⌘T (the composer's) for the next thinking level.
struct ModelPicker: View {
    let engine: EngineController
    let selected: ModelRef?
    var role: EngineController.ModelRole = .chat
    /// The composer's Thinking row, for the model in use; nil where there's nothing to set.
    var thinking: ThinkingChoice?
    /// Coding agents' models (Claude Code runs the whole conversation, docs/spec/31): only where a conversation starts or
    /// continues (the composer, start pages, the Build and chat defaults), not for agents, Quick Chat or background work.
    var agents = false
    let onPick: (ModelRef) -> Void
    @State private var query = ""
    @State private var highlighted: String?
    /// The row whose side menu is open ("provider|openrouter", "agent|claude-code", "thinking"), the item highlighted
    /// there (keyboard or pointer), and what it has unfolded.
    @State private var openMenu: String?
    @State private var subHighlight: Int?
    @State private var showOlder = false
    @State private var showVariants = false
    @State private var rowFrames: [String: CGRect] = [:]
    @State private var submenu = AgentSubmenu()
    @FocusState private var searching: Bool
    @AppStorage("recentModels") private var recentRaw = ""

    static let width: CGFloat = 300

    /// The models of one provider or coding agent: a row in the menu.
    struct Group: Identifiable {
        let id: String
        /// Its models: an agent's in its own order; a provider's with what you used lately first, then the known makers.
        let models: [ModelInfo]
        var isAgent: Bool { models[0].isAgent }
        var key: String { "\(isAgent ? "agent" : "provider")|\(id)" }
    }

    var body: some View {
        VStack(spacing: 0) {
            TextField(hasAgents ? "Search models and agents" : "Search models", text: $query)
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .focused($searching)
                .padding(.horizontal, 14)
                .frame(height: 36)
            line
            if query.isEmpty { menu } else { results }
            line
            HStack {
                Button("Manage models…") { openSettings(.models) }
                    .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsLink)
                Spacer()
                Text("⌘↩ sets as default").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 14)
            .frame(height: 34)
        }
        .frame(width: Self.width)
        .background(Color.dsCard)
        .coordinateSpace(name: AgentSubmenu.space)
        .background(AgentSubmenu.Anchor(submenu: submenu))
        .onPreferenceChange(MenuRowFrames.self) { rowFrames = $0; syncSubmenu() }
        .onContinuousHover { phase in if case .active = phase { submenu.track(NSEvent.mouseLocation) } }
        .onChange(of: openMenu) { _, _ in showOlder = false; showVariants = false; syncSubmenu() }
        .onChange(of: subHighlight) { _, _ in syncSubmenu() }
        .onChange(of: showOlder) { _, _ in syncSubmenu() }
        .onChange(of: showVariants) { _, _ in syncSubmenu() }
        .onChange(of: thinking?.current) { _, _ in syncSubmenu() }
        .onDisappear { submenu.close() }
        .onAppear {
            searching = true
            // Captures: PIOPIO_DEMO_MODEL_QUERY types a search.
            if let q = ProcessInfo.processInfo.environment["PIOPIO_DEMO_MODEL_QUERY"] { query = q }
            highlighted = keys.first { $0 == "recent|\(selected?.provider ?? "")/\(selected?.id ?? "")" } ?? keys.first
            // PIOPIO_DEMO_AGENT_MENU=<provider>: open that agent's models at its side; PIOPIO_DEMO_PICKER_MENU=<row>
            // ("thinking", "provider|openrouter"): any row's.
            let env = ProcessInfo.processInfo.environment
            if let row = env["PIOPIO_DEMO_PICKER_MENU"] ?? env["PIOPIO_DEMO_AGENT_MENU"].map({ "agent|\($0)" }) {
                Task { try? await Task.sleep(for: .seconds(1)); highlighted = row; openMenu = row }
            }
        }
        .onChange(of: query) { _, _ in highlighted = keys.first; closeSubmenu() }
        .onKeyPress(.downArrow) {
            if subHighlight != nil { moveSub(1) } else { closeSubmenu(); move(1) }
            return .handled
        }
        .onKeyPress(.upArrow) {
            if subHighlight != nil { moveSub(-1) } else { closeSubmenu(); move(-1) }
            return .handled
        }
        .onKeyPress(.rightArrow) {
            guard subHighlight == nil, let key = highlighted, Self.opens(key), query.isEmpty else { return .ignored }
            openWithKeyboard(key)
            return .handled
        }
        .onKeyPress(.leftArrow) {
            guard openMenu != nil else { return .ignored }
            closeSubmenu()
            return .handled
        }
        .onKeyPress(.escape) {
            guard openMenu != nil else { return .ignored }
            closeSubmenu()
            return .handled
        }
        .onKeyPress(.return, phases: .down) { press in
            if let i = subHighlight, subItems.indices.contains(i) {
                activate(subItems[i], setsDefault: press.modifiers.contains(.command))
                return .handled
            }
            guard let key = highlighted else { return .ignored }
            if key.hasPrefix("provider|") || key == "thinking" { openWithKeyboard(key); return .handled }
            guard let model = model(for: key) else { return .ignored }
            if press.modifiers.contains(.command) { engine.setModel(model.ref, for: role) }
            pick(model)
            return .handled
        }
    }

    private var line: some View { Rectangle().fill(Color.dsLine).frame(height: 0.5) }

    // MARK: The menu

    private var menu: some View {
        VStack(alignment: .leading, spacing: 0) {
            if groups.isEmpty {
                Text(engine.models.isEmpty ? "Loading models…" : "No models yet.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg3)
                    .frame(maxWidth: .infinity).padding(.vertical, 28)
            } else {
                if !recents.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Recent").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                            .padding(.horizontal, 14).padding(.top, 3).padding(.bottom, 2)
                        ForEach(recents, id: \.ref) { m in modelRow(m, key: "recent|\(m.provider)/\(m.id)") }
                    }
                    .padding(.vertical, 5)
                    line
                }
                VStack(spacing: 0) { ForEach(groups) { groupRow($0) } }.padding(.vertical, 5)
                if let thinking {
                    line
                    thinkingRow(thinking).padding(.vertical, 5)
                }
            }
        }
    }

    /// While searching: the models that match under who runs them (docs/design/model-picker N1), so a name has the
    /// row's whole width; one still too long is cut in the middle, where these names differ, and whole in its tooltip.
    private var results: some View {
        let found = self.found
        let count = found.reduce(0) { $0 + $1.models.count }
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(found) { g in
                        Text(Self.providerTag(g.models[0])).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                            .padding(.horizontal, 14).padding(.top, 6).padding(.bottom, 2)
                        ForEach(g.models, id: \.ref) { m in modelRow(m, key: "hit|\(m.provider)/\(m.id)", showsProvider: false) }
                    }
                }
                .padding(.vertical, 5)
            }
            .frame(height: count == 0 ? 80 : min(CGFloat(count) * 28 + CGFloat(found.count) * 24 + 10, 364))
            .overlay { if count == 0 { Text("No models match.").font(.system(size: 13)).foregroundStyle(Color.dsFg3) } }
            .onChange(of: highlighted) { _, key in if let key { proxy.scrollTo(key) } }
        }
    }

    /// One model: ✓ on the one in use, the agent glyph for a coding agent's, and who runs it (or, used up, when the
    /// agent's plan is back, docs/spec/67 QP5; how full it is stays on the agent's own row).
    private func modelRow(_ m: ModelInfo, key: String, showsProvider: Bool = true) -> some View {
        let plan = m.isAgent ? planLine(m).flatMap { $0.warn ? $0 : nil } : nil
        return MenuRow(highlighted: highlighted == key, checked: m.ref == selected, glyph: m.isAgent, title: Self.shortName(m),
                       detail: plan?.text ?? (showsProvider ? Self.providerTag(m) : nil), warn: plan?.warn ?? false) { pick(m) }
            .id(key)
            .help(Self.tooltip(m))
            .onHover { inside in
                if inside { hover(key) } else if submenu.hovered == key { submenu.hovered = nil }
            }
            .contextMenu { Button("Set as Default for \(Self.roleName(role))") { engine.setModel(m.ref, for: role) } }
    }

    /// A provider (how many models) or a coding agent (its plan, or how full it is), with its models at its side.
    private func groupRow(_ g: Group) -> some View {
        let first = g.models[0]
        let chosen = g.isAgent ? chosenModel(g) : nil
        let plan = chosen.flatMap(planLine)
        let detail = g.isAgent ? plan?.text ?? Self.planLabel(first) : "\(g.models.count)"
        return sideMenuRow(g.key, MenuRow(highlighted: highlighted == g.key || openMenu == g.key, glyph: g.isAgent, title: Self.providerTag(first),
                                          detail: detail, warn: plan?.warn ?? false, chevron: true) {
            if let chosen { pick(chosen) } else { open(g.key) }
        })
    }

    private func thinkingRow(_ t: ThinkingChoice) -> some View {
        sideMenuRow("thinking", MenuRow(highlighted: highlighted == "thinking" || openMenu == "thinking", title: "Thinking",
                                        detail: ThinkingWords.title(ThinkingWords.clamp(t.current, to: t.levels)) ?? "Default", chevron: true) { open("thinking") })
    }

    /// A row with a side menu: where it is, for the side menu to line up with it, and the pointer over it.
    private func sideMenuRow(_ key: String, _ row: MenuRow) -> some View {
        row.id(key)
            .background(GeometryReader { g in Color.clear.preference(key: MenuRowFrames.self, value: [key: g.frame(in: .named(AgentSubmenu.space))]) })
            .onHover { inside in
                if inside { hover(key) } else if submenu.hovered == key { submenu.hovered = nil }
            }
    }

    /// What the agent's plan adds to its line, from half full; amber when used up.
    private func planLine(_ m: ModelInfo) -> (text: String, warn: Bool)? {
        engine.agentPlan(m.provider).flatMap { PlanWords.picker($0, model: Self.shortName(m)) }.map { ($0.text, $0.warn) }
    }

    // MARK: Side menus

    static func opens(_ key: String) -> Bool { key.hasPrefix("provider|") || key.hasPrefix("agent|") || key == "thinking" }

    /// The pointer entered a row: highlight it, open its side menu after a beat, or close the open one. While the pointer
    /// heads for the open side menu, rows it crosses on the way are skipped, then looked at again once it rests.
    private func hover(_ key: String) {
        submenu.hovered = key
        if let open = openMenu, key != open, submenu.headingIn() {
            submenu.later(0.3) { if submenu.hovered == key { hover(key) } }
            return
        }
        highlighted = key
        if Self.opens(key) {
            if key == openMenu { submenu.cancel(); subHighlight = nil; return }
            submenu.later(0.1) {
                guard submenu.hovered == key else { return }
                subHighlight = nil
                openMenu = key
            }
        } else if openMenu != nil {
            submenu.later(0.15) { if submenu.hovered == key { closeSubmenu() } }
        }
    }

    private func open(_ key: String) {
        submenu.cancel()
        highlighted = key
        openMenu = key
    }

    /// → or ↩ on a row: its side menu, starting on what's in use.
    private func openWithKeyboard(_ key: String) {
        if let g = groups.first(where: { $0.key == key }), g.isAgent { showOlder = !Self.current(g).contains(chosenModel(g)) }
        openMenu = key
        let items = submenuItems(key)
        subHighlight = items.firstIndex { $0.checked && $0.kind == .item } ?? items.firstIndex { $0.kind == .item }
    }

    private func closeSubmenu() {
        submenu.cancel()
        openMenu = nil
        subHighlight = nil
    }

    private func moveSub(_ by: Int) {
        let selectable = subItems.indices.filter { subItems[$0].kind == .item }
        guard !selectable.isEmpty else { return }
        let at = subHighlight.flatMap { selectable.firstIndex(of: $0) } ?? -1
        subHighlight = selectable[max(0, min(selectable.count - 1, at + by))]
    }

    /// An agent's main models (Claude Code: Opus, Sonnet, Fable, Haiku), then "Older models", unfolded on demand.
    static func current(_ group: Group) -> [ModelInfo] { Array(group.models.prefix(4)) }

    private var subItems: [SubmenuItem] { openMenu.map(submenuItems) ?? [] }

    /// What a row opens: a provider's models (variants folded), an agent's (older ones folded), or the levels of the
    /// model in use.
    private func submenuItems(_ key: String) -> [SubmenuItem] {
        if key == "thinking", let t = thinking {
            let current = ThinkingWords.clamp(t.current, to: t.levels)
            var items = [SubmenuItem(kind: .caption, title: t.caption)]
            if t.allowsDefault { items.append(SubmenuItem(id: "level|default", title: "Default", detail: "its own choice", checked: current == nil)) }
            items += t.levels.map { SubmenuItem(id: "level|\($0)", title: ThinkingWords.title($0) ?? $0, detail: ThinkingWords.hint($0, in: t.levels), checked: current == $0) }
            return items + [SubmenuItem(kind: .divider), SubmenuItem(kind: .caption, title: "⌘T moves to the next level")]
        }
        guard let g = groups.first(where: { $0.key == key }) else { return [] }
        let item = { (m: ModelInfo, detail: String?) in SubmenuItem(id: "model|\(m.provider)/\(m.id)", title: Self.shortName(m), detail: detail, checked: m.ref == selected, dim: detail != nil && m.isAgent, help: Self.tooltip(m)) }
        if g.isAgent {
            let plan = engine.agentPlan(g.id)
            let held = { (m: ModelInfo) in plan.flatMap { PlanWords.held($0, model: Self.shortName(m)) } }
            let rest = g.models.count - Self.current(g).count
            if rest <= 0 || showOlder { return g.models.map { item($0, held($0)) } }
            return Self.current(g).map { item($0, held($0)) } + [SubmenuItem(kind: .divider), SubmenuItem(id: "older", title: "Older models", detail: "\(rest)", dim: true)]
        }
        let listed = showVariants ? g.models : g.models.filter { !Self.isVariant($0) || $0.ref == selected }
        let hidden = g.models.count - listed.count
        let items = listed.map { m in SubmenuItem(id: "model|\(m.provider)/\(m.id)", title: Self.shortName(m), detail: trait(m), checked: m.ref == selected, help: Self.tooltip(m)) }
        return hidden > 0 ? items + [SubmenuItem(kind: .divider), SubmenuItem(id: "variants", title: "Show \(hidden) more variant\(hidden == 1 ? "" : "s")", dim: true)] : items
    }

    private func activate(_ item: SubmenuItem, setsDefault: Bool) {
        switch item.id {
        case "older": showOlder = true
        case "variants": showVariants = true
        case let id where id.hasPrefix("level|"):
            thinking?.set(String(id.dropFirst("level|".count)))
            closeSubmenu()
        case let id where id.hasPrefix("model|"):
            let ref = id.dropFirst("model|".count)
            guard let m = engine.models.first(where: { "\($0.provider)/\($0.id)" == ref }) else { return }
            if setsDefault { engine.setModel(m.ref, for: role) }
            pick(m)
        default: break
        }
    }

    private func syncSubmenu() {
        guard let key = openMenu, query.isEmpty, let frame = rowFrames[key] else { submenu.close(); return }
        submenu.show(
            AnyView(SubmenuList(
                items: submenuItems(key), highlighted: subHighlight,
                onHover: { subHighlight = $0; submenu.cancel() },
                onPick: { activate($0, setsDefault: NSEvent.modifierFlags.contains(.command)) }
            )),
            row: frame
        )
    }

    private func chosenModel(_ group: Group) -> ModelInfo {
        if let selected, selected.provider == group.id, let m = group.models.first(where: { $0.ref == selected }) { return m }
        if let last = recent.first(where: { $0.hasPrefix("\(group.id)/") }), let m = group.models.first(where: { "\($0.provider)/\($0.id)" == last }) { return m }
        return group.models[0]
    }

    /// A few words on what it's like, beside its name in a provider's models: "premium", "free", "default".
    private func trait(_ m: ModelInfo) -> String? {
        if engine.model(for: role) == m.ref { return "default" }
        switch Self.tier(m) {
        case "Free": return "free"
        case "Plan": return "in your plan"
        case "Yours": return m.billing == "On this Mac" ? "on this Mac" : "your server"
        case "$": return "low cost"
        case "$$": return "mid-priced"
        case "$$$": return "premium"
        default: return nil
        }
    }

    // MARK: Data

    private var hasAgents: Bool { agents && engine.models.contains(where: \.isAgent) }

    private var pool: [ModelInfo] { engine.models.filter { agents || !$0.isAgent } }

    private var recent: [String] { recentRaw.split(separator: "\n").map(String.init) }

    /// The model in use, then the last ones you picked: three at most.
    private var recents: [ModelInfo] {
        let keys = (selected.map { ["\($0.provider)/\($0.id)"] } ?? []) + recent
        var seen = Set<String>(), out: [ModelInfo] = []
        let pool = self.pool
        for key in keys where out.count < 3 && seen.insert(key).inserted {
            if let m = pool.first(where: { "\($0.provider)/\($0.id)" == key }) { out.append(m) }
        }
        return out
    }

    private static let providerOrder = ["openrouter", "faux", "openai", "openai-api"]

    /// Providers first (OpenRouter leading), then coding agents in the engine's order.
    private var groups: [Group] {
        let pool = self.pool
        var order: [String] = []
        for m in pool where !order.contains(m.provider) { order.append(m.provider) }
        let byProvider = Dictionary(grouping: pool, by: \.provider)
        let rank = { (p: String) -> (Int, Int, String) in
            byProvider[p]![0].isAgent ? (1, order.firstIndex(of: p) ?? 0, "") : (0, Self.providerOrder.firstIndex(of: p) ?? 9, p)
        }
        let recents = (selected.map { ["\($0.provider)/\($0.id)"] } ?? []) + recent
        return order.sorted { rank($0) < rank($1) }.map { provider in
            let models = byProvider[provider]!
            if models[0].isAgent { return Group(id: provider, models: models) }
            return Group(id: provider, models: models.sorted { a, b in
                let ra = recents.firstIndex(of: "\(a.provider)/\(a.id)") ?? 99, rb = recents.firstIndex(of: "\(b.provider)/\(b.id)") ?? 99
                if ra != rb { return ra < rb }
                let ma = Self.makerRank(a), mb = Self.makerRank(b)
                return ma != mb ? ma < mb : Self.shortName(a) < Self.shortName(b)
            })
        }
    }

    /// The models that match the search, by provider in the menu's order: in each, what you used lately first. 200 at most.
    private var found: [Group] {
        let terms = query.lowercased().split(separator: " ")
        let recents = recent
        var left = 200
        return groups.compactMap { g in
            let matched = g.models.enumerated().filter { _, m in
                let traits = (Self.isFree(m) ? "free " : "") + (m.supports.vision ? "vision images " : "") + (m.supports.reasoning ? "reasoning thinking " : "")
                let hay = "\(m.name) \(m.id) \(m.provider) \(m.providerName ?? "") \(m.billing ?? "") \(traits)".lowercased()
                return terms.allSatisfy { hay.contains($0) }
            }
            let sorted = matched.sorted { a, b in
                let ra = recents.firstIndex(of: "\(a.element.provider)/\(a.element.id)") ?? 99, rb = recents.firstIndex(of: "\(b.element.provider)/\(b.element.id)") ?? 99
                return ra != rb ? ra < rb : a.offset < b.offset
            }.map(\.element).prefix(left)
            left -= sorted.count
            return sorted.isEmpty ? nil : Group(id: g.id, models: Array(sorted))
        }
    }

    /// A model's tooltip: its whole name and id, then its price and context.
    static func tooltip(_ m: ModelInfo) -> String {
        "\(shortName(m))\n\(m.id)\n\(price(m)) per million tokens, input / output · \(context(m)) context"
    }

    private static func makerRank(_ m: ModelInfo) -> Int {
        knownMakers.firstIndex { $0.caseInsensitiveCompare(maker(m)) == .orderedSame } ?? knownMakers.count
    }

    /// Row keys in display order (keyboard navigation).
    private var keys: [String] {
        if !query.isEmpty { return found.flatMap(\.models).map { "hit|\($0.provider)/\($0.id)" } }
        return recents.map { "recent|\($0.provider)/\($0.id)" } + groups.map(\.key) + (thinking == nil ? [] : ["thinking"])
    }

    private func model(for key: String) -> ModelInfo? {
        if key.hasPrefix("agent|") { return groups.first { $0.key == key }.map(chosenModel) }
        guard let ref = key.split(separator: "|", maxSplits: 1).last else { return nil }
        return engine.models.first { "\($0.provider)/\($0.id)" == ref }
    }

    private func move(_ by: Int) {
        let all = keys
        guard !all.isEmpty else { return }
        let i = highlighted.flatMap { all.firstIndex(of: $0) } ?? -1
        highlighted = all[max(0, min(all.count - 1, i + by))]
    }

    private func pick(_ model: ModelInfo) {
        closeSubmenu()
        let key = "\(model.provider)/\(model.id)"
        recentRaw = ([key] + recent.filter { $0 != key }).prefix(8).joined(separator: "\n")
        onPick(model.ref)
    }

    // MARK: Formatting

    private static let knownMakers = ["Anthropic", "OpenAI", "Google", "xAI", "Meta", "Mistral", "DeepSeek", "Qwen", "Moonshot", "Z.ai"]

    /// "Anthropic: Claude Haiku 5.5" → "Anthropic"; otherwise the id's vendor ("anthropic/…") or the provider.
    static func maker(_ m: ModelInfo) -> String {
        if m.isAgent { return "Runs in \(m.providerName ?? "the agent")" }
        if m.provider.hasPrefix("custom-") { return m.providerName ?? "Custom" }
        if m.provider == "openai" || m.provider == "openai-api" { return "OpenAI" }
        if let colon = m.name.firstIndex(of: ":") { return String(m.name[..<colon]).trimmingCharacters(in: .whitespaces) }
        if let slash = m.id.firstIndex(of: "/") { return String(m.id[..<slash]).capitalized }
        return m.provider.capitalized
    }

    /// How the picker and chips name where a model runs: "ChatGPT", "OpenAI API", "OpenRouter".
    static func providerTag(_ m: ModelInfo) -> String {
        switch m.provider {
        case "openai": "ChatGPT"
        case "openai-api": "OpenAI API"
        case "openrouter": "OpenRouter"
        default: m.providerName ?? m.provider.capitalized
        }
    }

    /// "Claude Pro plan" → "Pro plan", "Google AI Pro plan" → "AI Pro plan", "ChatGPT Plus plan" → "Plus plan": the
    /// agent's row already names who it's from.
    static func planLabel(_ m: ModelInfo) -> String? {
        guard let billing = m.billing else { return nil }
        for brand in ["Claude ", "ChatGPT ", "Google "] where billing.hasPrefix(brand) && billing.count > brand.count + 5 {
            return String(billing.dropFirst(brand.count))
        }
        return billing
    }

    static func shortName(_ m: ModelInfo) -> String {
        guard let colon = m.name.firstIndex(of: ":") else { return m.name }
        return String(m.name[m.name.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
    }

    static func isFree(_ m: ModelInfo) -> Bool { m.pricing.input == 0 && m.pricing.output == 0 }

    /// "$" under $2, "$$" under $15, "$$$" above, per million output tokens; "Plan" when a subscription pays.
    static func tier(_ m: ModelInfo) -> String {
        if m.isAgent || m.billing?.contains("subscription") == true { return "Plan" }
        if m.billing == "Your server" || m.billing == "On this Mac" { return "Yours" }
        if isFree(m) { return "Free" }
        return m.pricing.output < 2 ? "$" : m.pricing.output < 15 ? "$$" : "$$$"
    }

    /// OpenRouter's routing aliases (":free", ":nitro", ":beta", "-latest") and dated or batch snapshots of a model.
    static func isVariant(_ m: ModelInfo) -> Bool {
        let id = m.id.lowercased()
        if id.contains(":") || id.hasSuffix("-latest") || id.contains("batch") { return true }
        return id.range(of: #"-\d{4}-?\d{2}-?\d{2}$"#, options: .regularExpression) != nil
            || id.range(of: #"-\d{4}$"#, options: .regularExpression) != nil
    }

    static func blurb(_ m: ModelInfo) -> String {
        var can = [String]()
        if m.supports.reasoning { can.append("reasons before answering") }
        if m.supports.vision { can.append("reads images") }
        let size = m.contextWindow >= 500_000 ? "Reads very long documents" : m.contextWindow >= 100_000 ? "Reads long documents" : "Suited to short exchanges"
        return can.isEmpty ? "\(size)." : "\(size); \(can.joined(separator: " and "))."
    }

    static func tokens(_ v: Double) -> String {
        v >= 1_000_000 ? String(format: "%gM", (v / 100_000).rounded() / 10) : v >= 1000 ? "\(Int(v / 1000))K" : "\(Int(v))"
    }

    static func roleName(_ role: EngineController.ModelRole) -> String {
        switch role {
        case .build: "Build sessions"
        case .chat: "conversations"
        case .quick: "Quick Chat"
        case .agent: "new agents"
        }
    }

    static func price(_ m: ModelInfo) -> String {
        if isFree(m) { return "Free" }
        let f = { (v: Double) in v >= 10 ? String(format: "$%.0f", v) : String(format: "$%.2f", v) }
        return "\(f(m.pricing.input)) / \(f(m.pricing.output))"
    }

    static func context(_ m: ModelInfo) -> String {
        if m.contextWindow <= 0 { return "unknown" }
        return m.contextWindow >= 1_000_000 ? String(format: "%gM", (m.contextWindow / 100_000).rounded() / 10) : "\(Int(m.contextWindow / 1000))K"
    }
}

/// One line of the picker, drawn like a menu item: ✓ column, the agent glyph, the name, a grey word on the right, and a
/// chevron where a side menu opens.
private struct MenuRow: View {
    var highlighted: Bool
    var checked = false
    var glyph = false
    let title: String
    var detail: String?
    var warn = false
    var chevron = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: "checkmark").font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Color.dsFg2).opacity(checked ? 1 : 0).frame(width: 12)
                if glyph { AgentGlyph(size: 11) }
                Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 10)
                if let detail, !detail.isEmpty {
                    Text(detail).font(.system(size: 12)).foregroundStyle(warn ? Color.dsWarn : Color.dsFg3).lineLimit(1)
                }
                if chevron { Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.dsFg3) }
            }
            .padding(.horizontal, 8)
            .frame(height: 28)
            .background(highlighted ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 5)
    }
}

/// A line of a side menu: a model or level to pick, a grey caption, or a divider.
struct SubmenuItem: Hashable {
    enum Kind: Hashable { case item, caption, divider }
    var kind: Kind = .item
    var id = ""
    var title = ""
    var detail: String?
    var checked = false
    var dim = false
    /// A model's whole name and id, for when the line cuts it.
    var help: String?
}

/// The rows' frames in the picker, where their side menus line up.
private struct MenuRowFrames: PreferenceKey {
    static let defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) { value.merge(nextValue()) { $1 } }
}

/// A row's side menu (docs/design/model-picker A, A2): ✓ on what's in use, a word on the right. A long one (a
/// provider's hundreds of models) scrolls. The picker owns its state, so the keyboard and the pointer agree.
private struct SubmenuList: View {
    let items: [SubmenuItem]
    let highlighted: Int?
    let onHover: (Int) -> Void
    let onPick: (SubmenuItem) -> Void

    var body: some View {
        Group {
            if items.count > 14 {
                ScrollViewReader { proxy in
                    ScrollView { list }
                        .frame(height: 14 * 28 + 10)
                        .onAppear { if let i = highlighted ?? items.firstIndex(where: \.checked) { proxy.scrollTo(i, anchor: .center) } }
                        .onChange(of: highlighted) { _, i in if let i { proxy.scrollTo(i) } }
                }
            } else {
                list
            }
        }
        .frame(width: 240)
        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                switch item.kind {
                case .divider:
                    Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.horizontal, 6).padding(.vertical, 4)
                case .caption:
                    Text(item.title).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).lineLimit(1)
                        .padding(.horizontal, 8).frame(height: 24, alignment: .leading)
                case .item:
                    Button { onPick(item) } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "checkmark").font(.system(size: 10.5, weight: .semibold))
                                .foregroundStyle(Color.dsFg2).opacity(item.checked ? 1 : 0).frame(width: 12)
                            Text(item.title).font(.system(size: 13)).foregroundStyle(item.dim ? Color.dsFg2 : Color.dsFg).lineLimit(1).truncationMode(.middle)
                            Spacer(minLength: 8)
                            if let detail = item.detail { Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1) }
                        }
                        .padding(.horizontal, 8).frame(height: 28)
                        .background(highlighted == i ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help(item.help ?? "")
                    .onHover { if $0 { onHover(i) } }
                    .id(i)
                }
            }
        }
        .padding(5)
    }
}

/// The window a row's side menu opens in: a borderless child panel of the picker's popover window, flush with the
/// picker's right edge (its left one when the screen ends), its first line level with the row. A SwiftUI popover
/// would bring an arrow and a gap. It never becomes key, so the search field keeps the keyboard.
@MainActor final class AgentSubmenu {
    static let space = "modelPicker"

    /// The picker's own view, to place the panel from the rows' frames.
    fileprivate weak var host: NSView?
    private var panel: NSPanel?
    private var hosting: NSHostingView<AnyView>?
    private var task: Task<Void, Never>?
    /// The row under the pointer, if any.
    var hovered: String?
    /// The pointer's last two positions on screen, to tell whether it's heading for the panel.
    private var prev: NSPoint?
    private var now: NSPoint?

    func track(_ p: NSPoint) { if p != now { prev = now; now = p } }

    /// Runs `action` after `delay`, replacing what was waiting.
    func later(_ delay: Double, _ action: @escaping @MainActor () -> Void) {
        task?.cancel()
        task = Task { @MainActor in
            try? await Task.sleep(for: .seconds(delay))
            if !Task.isCancelled { action() }
        }
    }

    func cancel() { task?.cancel(); task = nil }

    /// Whether the pointer is moving into the open panel: it lies in the triangle between where it was and the panel's
    /// near edge (with some slack above and below).
    func headingIn() -> Bool {
        guard let panel, panel.isVisible, let a = prev else { return false }
        let p = NSEvent.mouseLocation, f = panel.frame
        let edge = abs(f.minX - a.x) < abs(f.maxX - a.x) ? f.minX : f.maxX
        let b = NSPoint(x: edge, y: f.maxY + 20), c = NSPoint(x: edge, y: f.minY - 20)
        func side(_ p1: NSPoint, _ p2: NSPoint, _ p3: NSPoint) -> CGFloat { (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y) }
        let d1 = side(p, a, b), d2 = side(p, b, c), d3 = side(p, c, a)
        return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
    }

    /// Shows `content` beside `row` (a frame in the picker's coordinate space), or updates it in place.
    func show(_ content: AnyView, row: CGRect) {
        guard let host, let window = host.window else { return }
        let panel = panel ?? makePanel()
        hosting?.rootView = content
        let size = hosting?.fittingSize ?? .zero
        let rowOnScreen = window.convertToScreen(host.convert(row, to: nil))
        let picker = window.convertToScreen(host.convert(host.bounds, to: nil))
        let visible = window.screen?.visibleFrame ?? .infinite
        var x = picker.maxX - 2
        if x + size.width > visible.maxX { x = picker.minX - size.width + 2 }
        // The first model sits level with the row: the panel's padding above it.
        let y = max(visible.minY, min(rowOnScreen.maxY + 5 - size.height, visible.maxY - size.height))
        panel.appearance = window.effectiveAppearance
        panel.setFrame(NSRect(x: x, y: y, width: size.width, height: size.height), display: true)
        if panel.parent !== window {
            panel.parent?.removeChildWindow(panel)
            window.addChildWindow(panel, ordered: .above)
        }
        panel.orderFront(nil)
        panel.invalidateShadow()
    }

    func close() {
        cancel()
        guard let panel, panel.isVisible || panel.parent != nil else { return }
        panel.parent?.removeChildWindow(panel)
        panel.orderOut(nil)
    }

    private func makePanel() -> NSPanel {
        let panel = Panel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = true
        let hosting = FirstClickHostingView(rootView: AnyView(EmptyView()))
        panel.contentView = hosting
        self.panel = panel
        self.hosting = hosting
        return panel
    }

    private final class Panel: NSPanel {
        override var canBecomeKey: Bool { false }
        override var canBecomeMain: Bool { false }
    }

    /// Clicks land on the first try, though the panel is never key.
    private final class FirstClickHostingView: NSHostingView<AnyView> {
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    }

    /// Hands the picker's view to the submenu. Flipped, so frames read top-down as in SwiftUI.
    struct Anchor: NSViewRepresentable {
        let submenu: AgentSubmenu
        func makeNSView(context: Context) -> NSView { let v = Flipped(); submenu.host = v; return v }
        func updateNSView(_ view: NSView, context: Context) { submenu.host = view }
        private final class Flipped: NSView { override var isFlipped: Bool { true } }
    }
}
