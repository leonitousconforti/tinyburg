/**
 * The scopes as a picker, shared by the create-key form and the admin
 * scope editor.
 *
 * One section per game. Its header is the game itself, then one card each for
 * the game's `:read` and `:write` scopes, with the area scopes on that side
 * and the endpoint scopes under them, each a plain checkbox line indented one
 * step deeper than the one above.
 * Picking a scope grants everything beneath it, so the lines under a picked
 * scope show as checked and cannot be unpicked on their own - they are
 * implied, not chosen. A scope the page does not offer at all (the writes, on
 * the self-serve form) is still listed, muted with its box disabled, so a
 * visitor can see what exists and what they would have to ask for.
 *
 * A selection is the nodes that were picked and nothing beneath them: a key
 * that lists both `tinytower:read` and `tinytower:sync:pull_save` says nothing
 * the shorter one does not, so {@link toggleScope} keeps it to the shorter one.
 */

import type { Html } from "effect/ui/html";

import type { CatalogBranch, CatalogGame, CatalogNode, CatalogSide } from "./backend.ts";

const sideNodes = (side: CatalogSide): ReadonlyArray<CatalogNode> => [
    side,
    ...side.areas.flatMap((area) => [area, ...area.children]),
];

/** Every scope in the catalog, in display order. */
export const flatten = (catalog: ReadonlyArray<CatalogGame>): ReadonlyArray<CatalogNode> =>
    catalog.flatMap((game) => [game, ...sideNodes(game.read), ...sideNodes(game.write)]);

/** The catalog as a lookup, for the chips on a key row. */
export const descriptionsOf = (catalog: ReadonlyArray<CatalogGame>): ReadonlyMap<string, string> =>
    new Map(flatten(catalog).map((node) => [node.name, node.description]));

/**
 * Node name to the names of every node above it. What a node is beneath is
 * what grants it: an endpoint scope is under its area's side, the game's side
 * and the game; an area's side is under the game's side and the game; and
 * each of the game's sides is under the game.
 */
const ancestorsOf = (catalog: ReadonlyArray<CatalogGame>): ReadonlyMap<string, ReadonlyArray<string>> =>
    new Map(
        catalog.flatMap((game) =>
            [game.read, game.write].flatMap((side): Array<[string, ReadonlyArray<string>]> => [
                [side.name, [game.name]],
                ...side.areas.flatMap((area): Array<[string, ReadonlyArray<string>]> => [
                    [area.name, [side.name, game.name]],
                    ...area.children.map((leaf): [string, ReadonlyArray<string>] => [
                        leaf.name,
                        [area.name, side.name, game.name],
                    ]),
                ]),
            ])
        )
    );

/** Node name to the names of every node beneath it: the inverse of {@link ancestorsOf}. */
const descendantsOf = (catalog: ReadonlyArray<CatalogGame>): ReadonlyMap<string, ReadonlyArray<string>> => {
    const below = new Map<string, Array<string>>();
    for (const [name, above] of ancestorsOf(catalog)) {
        for (const ancestor of above) {
            const list = below.get(ancestor) ?? [];
            list.push(name);
            below.set(ancestor, list);
        }
    }
    return below;
};

/**
 * Toggles one scope in a selection. Picking a node drops everything beneath
 * it from the selection, since the node now implies them; unpicking it leaves
 * the selection as it was without the node, so nothing beneath comes back
 * picked that was not picked before.
 */
export const toggleScope = (
    selected: ReadonlyArray<string>,
    name: string,
    catalog: ReadonlyArray<CatalogGame>
): ReadonlyArray<string> => {
    if (selected.includes(name)) return selected.filter((held) => held !== name);
    const implied = new Set(descendantsOf(catalog).get(name) ?? []);
    return [...selected.filter((held) => !implied.has(held)), name];
};

export interface PickerOptions<M> {
    readonly catalog: ReadonlyArray<CatalogGame>;
    readonly selected: ReadonlyArray<string>;
    readonly onToggle: (name: string) => M;
    /**
     * Whether this page offers a node at all. A node it does not is still
     * listed, muted and unpickable, so the tree reads the same everywhere.
     */
    readonly selectable: (node: CatalogNode) => boolean;
    /**
     * The game whose tree is on screen. One game shows at a time, chosen by
     * its tab; a name that matches no game (like the empty initial value)
     * falls back to the first. The selection spans every game regardless of
     * which is shown, so switching tabs never changes what is picked.
     */
    readonly activeGame: string;
    readonly onSelectGame: (name: string) => M;
}

type Rank = "game" | "side" | "area" | "leaf";

/**
 * The name as a row shows it. Under a game's heading every name starts with
 * the game's, which the heading has already said; the rows drop it so the
 * eye lands on what differs. Display only: the scope itself, and the chips
 * on a key, keep the full name.
 */
const shown = (name: string, strip: string | undefined): string =>
    strip !== undefined && name.startsWith(`${strip}:`) ? name.slice(strip.length + 1) : name;

const line = <M>(
    h: Html.H<M>,
    options: PickerOptions<M>,
    ancestors: ReadonlyMap<string, ReadonlyArray<string>>,
    node: CatalogNode,
    rank: Rank,
    strip?: string
) => {
    const picked = options.selected.includes(node.name);
    const implied = (ancestors.get(node.name) ?? []).some((above) => options.selected.includes(above));
    const offered = options.selectable(node);
    const enabled = offered && !implied;

    // Every side, area and leaf has a box, disabled where it cannot be picked:
    // because an ancestor already grants it, or because this page does not
    // offer it. An unoffered game gets none, being a heading over halves of
    // which one may well be on offer.
    const control =
        !offered && rank === "game"
            ? null
            : h.input
                  .class("mt-1 shrink-0")
                  .attr("type", "checkbox")
                  .disabled(!enabled)
                  .checked(picked || implied)
                  .on("change", options.onToggle(node.name));

    const tone = offered ? (implied ? "text-gray-500" : "text-gray-800") : "text-gray-400";
    const size = rank === "game" ? "text-2xl" : rank === "side" ? "text-xl" : rank === "area" ? "text-lg" : "text-base";

    return h.label
        .class(`flex items-start gap-2 ${enabled ? "cursor-pointer" : ""}`.trim())
        .children(
            control,
            h.span
                .class("min-w-0 leading-snug")
                .children(
                    h.span
                        .class(`font-mono ${size} ${tone}`)
                        .attr("title", node.name)
                        .children(shown(node.name, strip)),
                    h.span.class("font-mono text-sm text-gray-500").children(` · ${node.description}`)
                )
        );
};

const areaBlock = <M>(
    h: Html.H<M>,
    options: PickerOptions<M>,
    ancestors: ReadonlyMap<string, ReadonlyArray<string>>,
    area: CatalogBranch,
    strip: string
) =>
    h.div
        .class("flex flex-col gap-1")
        .children(
            line(h, options, ancestors, area, "area", strip),
            h.div
                .class("ml-5 flex flex-col gap-0.5")
                .children(area.children.map((leaf) => line(h, options, ancestors, leaf, "leaf", strip)))
        );

const sideCard = <M>(
    h: Html.H<M>,
    options: PickerOptions<M>,
    ancestors: ReadonlyMap<string, ReadonlyArray<string>>,
    side: CatalogSide,
    strip: string
) =>
    h.div
        .class("flex flex-col gap-2 rounded-lg border-2 border-gray-300 bg-white p-3")
        .children(
            line(h, options, ancestors, side, "side", strip),
            h.div
                .class("ml-5 flex flex-col gap-2")
                .children(side.areas.map((area) => areaBlock(h, options, ancestors, area, strip)))
        );

const tabClass =
    "font-mono -mb-0.5 cursor-pointer rounded-t-lg border-2 border-b-0 px-3 py-2 text-base transition-colors";
const activeTabTone = "border-gray-300 bg-white text-gray-800";
const inactiveTabTone = "border-transparent bg-gray-100 text-gray-500 hover:text-gray-800";

/** One game's block: its heading, then a card each for its reads and its writes. */
const gameSection = <M>(
    h: Html.H<M>,
    options: PickerOptions<M>,
    ancestors: ReadonlyMap<string, ReadonlyArray<string>>,
    game: CatalogGame
) =>
    h.section
        .class("flex flex-col gap-3")
        .children(
            line(h, options, ancestors, game, "game"),
            h.div
                .class("grid gap-3 sm:grid-cols-2")
                .children(
                    sideCard(h, options, ancestors, game.read, game.name),
                    sideCard(h, options, ancestors, game.write, game.name)
                )
        );

/**
 * The scopes as tabs: one tab per game, and only the chosen game's scopes
 * below it, its reads and writes side by side where there is room. Every
 * game's scopes are still in the one selection, so a key can span games; the
 * tabs only decide what is on screen.
 */
export const scopePicker = <M>(h: Html.H<M>, options: PickerOptions<M>) => {
    const ancestors = ancestorsOf(options.catalog);
    const active = options.catalog.find((game) => game.name === options.activeGame) ?? options.catalog[0];
    if (active === undefined) return null;
    return h.div.class("flex flex-col gap-3").children(
        h.div
            .class("flex flex-wrap gap-1 border-b-2 border-gray-300")
            .attr("role", "tablist")
            .children(
                options.catalog.map((game) => {
                    const selected = game.name === active.name;
                    return h.button
                        .class(`${tabClass} ${selected ? activeTabTone : inactiveTabTone}`)
                        .attrs({
                            type: "button",
                            role: "tab",
                            "aria-selected": selected ? "true" : "false",
                            title: game.description,
                        })
                        .on("click", options.onSelectGame(game.name))
                        .children(game.name);
                })
            ),
        gameSection(h, options, ancestors, active)
    );
};

/**
 * A scope a key holds, by name, with what it means on hover. A key may hold a
 * scope the catalog no longer lists - granted by hand, or renamed since - and
 * that still shows, as itself.
 */
export const scopeChip = <M>(h: Html.H<M>, descriptions: ReadonlyMap<string, string>, name: string) =>
    h.span
        .class("font-mono bg-sky-light/40 text-sky-dark rounded px-2 py-0.5 text-base")
        .attr("title", descriptions.get(name) ?? name)
        .children(name);
