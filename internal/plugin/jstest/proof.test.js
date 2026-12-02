// The proof SkyDemonConnect's answers carry, which both scripts check:
// their SHA-256 and HMAC against the known values, and their nonces. See
// routeserver.Proof for the server's side, which takes the same vector.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, quietConsole } = require("./load.js");

const NAMES = ["sha256", "hmacSha256", "hex", "newNonce", "withNonce"];

/** The proof's functions of each script, with the globals given. */
function scripts(globals) {
  const g1000 = load(
    "SkyDemonConnect/route-plugin.js",
    Object.assign(
      {
        console: quietConsole().console,
        msfssdk: { registerPlugin: () => {}, AvionicsPlugin: class {} },
      },
      globals,
    ),
    NAMES,
  );
  const efb = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    Object.assign(
      {
        console: quietConsole().console,
        msfssdk: { DisplayComponent: class {} },
        EFB_API: { use: () => {} },
      },
      globals,
    ),
    NAMES,
  );
  return { G1000: g1000, EFB: efb };
}

/** text's bytes, ASCII. */
function bytes(text) {
  return [...text].map((c) => c.charCodeAt(0));
}

test("sha256: as FIPS 180-2's examples, also over two blocks", () => {
  for (const [name, s] of Object.entries(scripts())) {
    for (const [text, want] of [
      ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
      [
        "abc",
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      ],
      [
        "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
      ],
    ]) {
      assert.equal(s.hex(s.sha256(bytes(text))), want, name + ": " + text);
    }
  }
});

test("hmacSha256: as RFC 4231 has it, and Go's routeserver.Proof", () => {
  for (const [name, s] of Object.entries(scripts())) {
    for (const [key, msg, want] of [
      [
        "Jefe",
        "what do ya want for nothing?",
        "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
      ],
      // A token and a nonce, as routeserver's test has them.
      [
        "0123456789abcdef0123456789abcdef",
        "00112233445566778899aabbccddeeff",
        "e2f18cb41fd0132236a07d04a640d4835d49aa14a1e3cadc7a6af79b13bd33bb",
      ],
      // A key longer than a block is hashed first.
      [
        "a".repeat(100),
        "x".repeat(200),
        "ad4a967360bab3e9967ccb0d7d1716af429b4695f7259eb6473c234e7f1a6863",
      ],
    ]) {
      assert.equal(s.hmacSha256(key, msg), want, name + ": " + key);
    }
  }
});

test("newNonce: 16 bytes in hex, of the sim's crypto where it has one", () => {
  const crypto = {
    getRandomValues: (a) => {
      for (let i = 0; i < a.length; i++) {
        a[i] = i * 17;
      }
      return a;
    },
  };
  for (const [name, s] of Object.entries(scripts({ crypto }))) {
    assert.equal(s.newNonce(), "00112233445566778899aabbccddeeff", name);
  }
  for (const [name, s] of Object.entries(scripts())) {
    const a = s.newNonce();
    assert.match(a, /^[0-9a-f]{32}$/, name);
    assert.notEqual(s.newNonce(), a, name);
  }
});

test("withNonce: the nonce as the URL's query parameter", () => {
  for (const [name, s] of Object.entries(scripts())) {
    assert.equal(
      s.withNonce("http://127.0.0.1:49080/route?plugin=x", "ab"),
      "http://127.0.0.1:49080/route?plugin=x&nonce=ab",
      name,
    );
    assert.equal(
      s.withNonce("http://127.0.0.1:49080/vatsim", "ab"),
      "http://127.0.0.1:49080/vatsim?nonce=ab",
      name,
    );
  }
});
