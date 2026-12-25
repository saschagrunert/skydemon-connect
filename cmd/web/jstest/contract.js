// web/planner.d.ts as a check of what planner.wasm answers: that every key
// is there and no other, that a value is of its type, one of the codes where
// there are some, and null only where the type says so. It reads as much of
// TypeScript as the contract is written in, and throws at anything else.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CONTRACT = path.join(__dirname, "../../../web/planner.d.ts");

/** The words, the texts and the signs of the contract, without its comments. */
function wordsOf(source) {
  const code = source.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, "");
  return code.match(/"[^"]*"|[\w$]+|[^\s\w$]/g);
}

/** Reads the contract's types, each by its name. */
class Reader {
  constructor(words) {
    this.words = words;
    this.at = 0;
  }

  next() {
    return this.words[this.at++];
  }

  /** Whether the next word is this one, which it then takes. */
  takes(word) {
    const is = this.words[this.at] === word;
    this.at += is ? 1 : 0;
    return is;
  }

  needs(word) {
    if (!this.takes(word)) {
      const near = this.words.slice(Math.max(this.at - 8, 0), this.at + 4);
      throw new Error(`planner.d.ts: no ${word} in: ${near.join(" ")}`);
    }
  }

  /** The types the contract exports: what isn't, is the page's global. */
  types() {
    const types = new Map();
    while (this.takes("export")) {
      const kind = this.next();
      const name = this.next();
      if (kind === "interface") {
        types.set(name, this.object());
      } else {
        this.needs("=");
        types.set(name, this.type());
        this.needs(";");
      }
    }
    this.needs("declare");
    return types;
  }

  object() {
    const keys = new Map();
    this.needs("{");
    while (!this.takes("}")) {
      const key = this.next();
      const optional = this.takes("?");
      if (this.takes("(")) {
        // A function, which no answer has.
        while (this.next() !== ";");
        continue;
      }
      this.needs(":");
      keys.set(key, { type: this.type(), optional });
      // The last of an object on one line has none after it.
      if (!this.takes(";") && this.words[this.at] !== "}") {
        this.needs(";");
      }
    }
    return { keys };
  }

  type() {
    this.takes("|");
    const any = [this.list()];
    while (this.takes("|")) {
      any.push(this.list());
    }
    return any.length > 1 ? { any } : any[0];
  }

  /** A type, one of an object's, X["key"], or a list of it. */
  list() {
    let type = this.one();
    while (this.takes("[")) {
      if (this.takes("]")) {
        type = { list: type };
      } else {
        type = { of: type, key: JSON.parse(this.next()) };
        this.needs("]");
      }
    }
    return type;
  }

  one() {
    if (this.takes("(")) {
      const type = this.type();
      this.needs(")");
      return type;
    }
    if (this.takes("[")) {
      const each = [];
      while (!this.takes("]")) {
        each.push(this.type());
        this.takes(",");
      }
      return { each };
    }
    if (this.words[this.at] === "{") {
      return this.object();
    }
    const word = this.next();
    if (word.startsWith('"')) {
      return { text: JSON.parse(word) };
    }
    if (this.takes("<")) {
      const given = [this.type()];
      while (this.takes(",")) {
        given.push(this.type());
      }
      this.needs(">");
      return { generic: word, given };
    }
    return { name: word };
  }
}

/** The contract: its types, with check of a value. */
class Contract {
  constructor(source = fs.readFileSync(CONTRACT, "utf8")) {
    this.types = new Reader(wordsOf(source)).types();
  }

  /** The names of the calls. */
  get calls() {
    return [...this.types.get("Calls").keys.keys()];
  }

  /** What is wrong with the answer of a call, in words. */
  wrongIn(call, answer) {
    const { type } = this.types.get("Calls").keys.get(call);
    return this.wrong(type.keys.get("answer").type, answer, call);
  }

  /** What is wrong with value, which is to be of the type, at a place. */
  wrong(type, value, at) {
    if (type.name) {
      return this.wrongNamed(type.name, value, at);
    }
    if (type.any) {
      const each = type.any.map((one) => this.wrong(one, value, at));
      // Of several the type it is of the most, so that its own fault shows.
      return each.reduce((best, one) =>
        one.length < best.length ? one : best,
      );
    }
    if (type.list) {
      return Array.isArray(value)
        ? value.flatMap((one, i) => this.wrong(type.list, one, `${at}[${i}]`))
        : [`${at}: ${shown(value)} is no list`];
    }
    if (type.each) {
      return Array.isArray(value) && value.length === type.each.length
        ? value.flatMap((one, i) =>
            this.wrong(type.each[i], one, `${at}[${i}]`),
          )
        : [`${at}: ${shown(value)} isn't ${type.each.length} values`];
    }
    if (type.keys) {
      return this.wrongObject(type.keys, value, at);
    }
    if (type.of) {
      const { keys } = this.types.get(type.of.name);
      return this.wrong(keys.get(type.key).type, value, at);
    }
    if (type.generic === "Record") {
      const keys = Object.keys(Object(value)).map((key) => [
        key,
        { type: type.given[1] },
      ]);
      return this.wrongObject(new Map(keys), value, at);
    }
    if ("text" in type) {
      return value === type.text ? [] : [`${at}: ${shown(value)} is no code`];
    }
    throw new Error(`planner.d.ts: ${JSON.stringify(type)} in ${at}`);
  }

  wrongNamed(name, value, at) {
    switch (name) {
      case "null":
        return value === null ? [] : [`${at}: ${shown(value)} isn't null`];
      case "number":
        return Number.isFinite(value)
          ? []
          : [`${at}: ${shown(value)} is no number`];
      case "string":
      case "boolean":
        return typeof value === name
          ? []
          : [`${at}: ${shown(value)} is no ${name}`];
    }
    if (!this.types.has(name)) {
      throw new Error(`planner.d.ts: no type ${name}`);
    }
    return this.wrong(this.types.get(name), value, at);
  }

  wrongObject(keys, value, at) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return [`${at}: ${shown(value)} is no object`];
    }
    const wrong = Object.keys(value)
      .filter((key) => !keys.has(key))
      .map((key) => `${at}.${key}: not in planner.d.ts`);
    for (const [key, { type, optional }] of keys) {
      if (Object.hasOwn(value, key)) {
        wrong.push(...this.wrong(type, value[key], `${at}.${key}`));
      } else if (!optional) {
        wrong.push(`${at}.${key}: missing`);
      }
    }
    return wrong;
  }
}

/** A value in a message, not all of a long one. */
const shown = (value) => String(JSON.stringify(value)).slice(0, 60);

module.exports = { Contract };
