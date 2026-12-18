import assert from "node:assert/strict";
import { Anki, Rejected, type Call } from "../src/anki";
import { modelParams } from "../src/card";
import { Synchronizer, type Workspace } from "../src/sync";
import { FIELDS, initialState, MODEL, type State, type Values } from "../src/types";

export const path = "公式/光学.md";
export const fragment = "### 折射定律\n\n$$x=1$$\n\n**推导**\n变化前\n\n**笔记**\n附注\n";
type Note = {
  id: number;
  fields: Values & { FormulaID: string } & Record<string, string>;
  deckName: string;
  tags: string[];
  modelName: string;
  cards: number[];
  reviews: number;
};

export class Lab implements Workspace {
  state: State = initialState();
  saved?: State;
  files = new Map([[path, fragment]]);
  mediaFiles = new Map<string, Uint8Array>();
  remoteMedia = new Map<string, string>();
  notes = new Map<number, Note>();
  profile = "Test";
  models: string[] = [];
  extraModels = new Map<string, typeof modelParams>();
  fields: string[] = [...FIELDS];
  template = { ...modelParams.cardTemplates[0]! };
  css = modelParams.css;
  decks: string[] = [];
  requests: string[] = [];
  writes: string[] = [];
  patches: Record<string, string>[] = [];
  failAdd = new Set<number>();
  failReadMedia = false;
  loseReceipt = false;
  failUpdate = false;
  badSave = false;
  changes = 0;
  count = 0;
  hook?: (action: string) => void;
  exists(p: string) {
    return this.files.has(p);
  }
  async read(p: string) {
    const text = this.files.get(p);
    if (text == null) throw new Error("gone");
    return text;
  }
  async replace(p: string, old: string, next: string) {
    assert.equal(this.files.get(p), old);
    this.files.set(p, next);
    this.changes++;
  }
  media = async (key: string) => {
    const value = this.mediaFiles.get(key);
    if (!value) throw new Error("media missing");
    return value;
  };
  async save(data: State) {
    if (this.badSave) throw new Error("disk full");
    this.saved = structuredClone(data);
  }
  call: Call = async <T>(action: Parameters<Call>[0], params: object = {}) => {
    this.requests.push(action);
    this.hook?.(action);
    return this.receive(action, params) as T;
  };
  private receive(action: string, p: any) {
    switch (action) {
      case "version":
        return 6;
      case "getActiveProfile":
        return this.profile;
      case "getMediaDirPath":
        return "X:/test/" + this.profile + "/collection.media";
      case "modelNames":
        return [...this.models];
      case "deckNames":
        return [...this.decks];
      case "modelFieldNames":
        return this.extraModels.get(p.modelName)?.inOrderFields ?? this.fields;
      case "modelTemplates":
        if (this.extraModels.has(p.modelName)) {
          const template = this.extraModels.get(p.modelName)!.cardTemplates[0]!;
          return { [template.Name]: template };
        }
        return { 公式: { ...this.template } };
      case "modelStyling":
        return { css: this.css };
      case "findNotes": {
        assert.match(p.query, /"note:(?:数理公式|知识点|代码) · Obsidian v1"/);
        assert.match(p.query, /"FormulaID:[a-f0-9-]{36}"/);
        return Array.from(this.notes.values())
          .filter((n) => p.query.includes(n.fields.FormulaID) && p.query.includes(`"note:${n.modelName}"`))
          .map((n) => n.id);
      }
      case "notesInfo":
        return p.notes.map((id: number) => {
          const note = this.notes.get(id);
          return note
            ? {
                noteId: id,
                modelName: note.modelName,
                cards: note.cards.slice(),
                tags: note.tags.slice(),
                fields: Object.fromEntries(Object.entries(note.fields).map(([k, value]) => [k, { value }])),
              }
            : {};
        });
      case "retrieveMediaFile":
        return this.remoteMedia.get(p.filename) ?? false;
      case "getMediaFilesNames":
        assert.equal(p.pattern, "af_*");
        return [...this.remoteMedia.keys()].filter((k) => k.startsWith("af_"));
    }
    this.writes.push(action);
    switch (action) {
      case "updateModelStyling":
        assert.equal(p.model.name, MODEL);
        this.css = p.model.css;
        return null;
      case "updateModelTemplates":
        assert.equal(p.model.name, MODEL);
        assert.deepEqual(Object.keys(p.model.templates.公式), ["Back"]);
        this.template.Back = p.model.templates.公式.Back;
        return null;
      case "createModel":
        this.models.push(p.modelName);
        if (p.modelName !== MODEL) this.extraModels.set(p.modelName, structuredClone(p));
        return 2000;
      case "createDeck":
        this.decks.push(p.deck);
        return 100;
      case "storeMediaFile":
        assert.equal(p.deleteExisting, false);
        if (this.failReadMedia) throw new Rejected("media failure");
        this.remoteMedia.set(p.filename, p.data);
        return p.filename;
      case "addNote": {
        const id = 1000 + ++this.count;
        if (this.failAdd.has(this.count)) throw new Rejected("rejected");
        assert.equal(p.note.options.allowDuplicate, false);
        assert.deepEqual(
          Object.keys(p.note.fields),
          this.extraModels.get(p.note.modelName)?.inOrderFields ?? FIELDS,
        );
        const note = { ...structuredClone(p.note), id, cards: [id + 900], reviews: 0 };
        this.notes.set(id, note);
        if (this.loseReceipt) throw new Error("connection lost");
        return id;
      }
      case "updateNoteFields":
        assert.deepEqual(Object.keys(p.note).sort(), ["fields", "id"]);
        if (this.failUpdate) throw new Rejected("update failed");
        this.patches.push(p.note.fields);
        Object.assign(this.notes.get(p.note.id)!.fields, p.note.fields);
        return null;
      default:
        throw new Error("Unexpected action " + action);
    }
  }
  get first() {
    return Array.from(this.notes.values())[0]!;
  }
  get entry() {
    return this.state.entries[this.first.fields.FormulaID]!;
  }
  get engine() {
    return new Synchronizer(this.state, this, new Anki(this.call));
  }
  edit(from: string, to: string, p = path) {
    const source = this.files.get(p)!;
    assert(source.includes(from));
    this.files.set(
      p,
      source.replace(from, () => to),
    );
  }
  async sync(scope = [...this.files.keys()], guards: string[] = []) {
    const engine = this.engine;
    const plan = await engine.preview(scope, guards);
    return plan.binding ? engine.apply(plan) : plan;
  }
}
