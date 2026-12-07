// The proof SkyDemonConnect's answers carry, which both scripts check:
// their SHA-256 and HMAC against the known values, the proof against
// routeserver.Proof's, whose test has the same values, and their nonces.
"use strict";

const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { createHash } = require("node:crypto");
const { test } = require("node:test");
const { URL } = require("node:url");
const { load, quietConsole, TOKEN, provenBy } = require("./load.js");

const NAMES = [
  "sha256",
  "hmacSha256",
  "hex",
  "utf8Bytes",
  "utf8Text",
  "targetOf",
  "proofOf",
  "fetchProven",
  "newNonce",
  "withNonce",
  "queryValue",
  "sentAs",
];

/**
 * The proof's functions of each script, with the globals given, installed
 * with token, if given: see load.
 */
function scripts(globals, token) {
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
    token,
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
    token,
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

test("sha256: as node's, at each length about a block's end, also of typed arrays", () => {
  for (const [name, s] of Object.entries(scripts())) {
    for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) {
      const data = Buffer.alloc(n);
      for (let i = 0; i < n; i++) {
        data[i] = (i * 151 + 7) & 0xff;
      }
      const want = createHash("sha256").update(data).digest("hex");
      assert.equal(s.hex(s.sha256([...data])), want, name + ": " + n);
      assert.equal(s.hex(s.sha256(new Uint8Array(data))), want, name);
    }
    // An array of plain numbers, not a typed one.
    assert.ok(Array.isArray(s.sha256([1, 2, 3])), name);
    assert.equal(s.hex(new Uint8Array([0, 15, 16, 255])), "000f10ff", name);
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
      // A token and a nonce, as SkyDemonConnect's.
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

test("utf8Bytes: as UTF-8 has text, also beyond ASCII and 0xffff", () => {
  for (const [name, s] of Object.entries(scripts())) {
    for (const text of [
      "",
      "abc",
      "Zürich",
      "✈ EDDP",
      "𝄞",
      "a\u07ff\u0800\uffff",
    ]) {
      assert.deepEqual(
        [...s.utf8Bytes(text)],
        [...Buffer.from(text, "utf8")],
        name + ": " + text,
      );
    }
  }
});

test("utf8Text: UTF-8 decoded, a byte of none U+FFFD", () => {
  for (const [name, s] of Object.entries(scripts())) {
    for (const text of ["", "abc", "Zürich ✈ 𝄞", "a\u07ff\u0800\uffff"]) {
      const bytes = [...Buffer.from(text, "utf8")];
      assert.equal(s.utf8Text(bytes), text, name + ": " + text);
    }
    const long = "Ä".repeat(5000);
    assert.equal(s.utf8Text([...Buffer.from(long, "utf8")]), long, name);
    for (const bytes of [
      [0xff, 0x41],
      [0xc3],
      [0xe2, 0x9c],
      [0xed, 0xa0, 0x80],
      [0xf0, 0x9d, 0x84],
      [0xc0, 0x80],
    ]) {
      assert.ok(s.utf8Text(bytes).includes("\ufffd"), name + ": " + bytes);
    }
  }
});

test("targetOf: the path and query of a URL", () => {
  for (const [name, s] of Object.entries(scripts())) {
    assert.equal(
      s.targetOf("http://127.0.0.1:49080/route?client=efb&plugin=x&nonce=ab"),
      "/route?client=efb&plugin=x&nonce=ab",
      name,
    );
    assert.equal(s.targetOf("http://127.0.0.1:49080/vatsim"), "/vatsim", name);
  }
});

// The target of a request with a set-up's text, as Go's TestProof has
// it: RequestURI, the query as it came.
const SETUP_TARGET =
  "/route?client=efb&plugin=p1&setup=Cockpit%20set-up%20waits%20for" +
  "%20the%20avionics%27%20power%20%28off%21%29%20%2A%20Z%C3%BCrich" +
  "%20%E2%9C%88%20%F0%9D%84%9E&nonce=00112233445566778899aabbccddeeff";

test("proofOf: as Go's routeserver.Proof, of the answer as a whole", () => {
  const token = "0123456789abcdef0123456789abcdef";
  const nonce = "00112233445566778899aabbccddeeff";
  /** An answer with status, and headers of these values, by name. */
  const resp = (status, values) => ({
    status,
    headers: { get: (h) => (h in values ? values[h] : null) },
  });
  for (const [name, s] of Object.entries(scripts())) {
    const route = resp(200, {
      "Skydemonconnect-Plugin": "p1",
      "Skydemonconnect-G1000": "G3000",
    });
    const body = '{"name":"Zürich ✈ 𝄞"}\n';
    const target = "/route?client=efb&plugin=p1&nonce=" + nonce;
    assert.equal(
      s.proofOf(token, "GET", target, route, s.utf8Bytes(body)),
      "1346093aaeca3bf46257234af673c4332d42fb8b57635cf9b598bd83ce264ca2",
      name,
    );
    assert.equal(
      s.proofOf(token, "POST", "/vatsim?nonce=" + nonce, resp(204, {}), []),
      "7b53b5b34ecc0484fa6f9be1753e95ccbcfb33c8246202515ab0be678da598fb",
      name,
    );
    // Of a set-up's text as the EFB app sends it, as Go's test has it,
    // whose server takes it so, see sentAs.
    const setup =
      "Cockpit set-up waits for the avionics' power (off!) * Zürich ✈ 𝄞";
    const sent = s.targetOf(
      s.sentAs(
        s.withNonce(
          "http://127.0.0.1:49080/route?client=efb&plugin=p1&setup=" +
            s.queryValue(setup),
          nonce,
        ),
      ),
    );
    assert.equal(sent, SETUP_TARGET, name);
    assert.equal(
      s.proofOf(token, "GET", sent, route, s.utf8Bytes(body)),
      "c57b8b6adeddb7a16693828b22173b720117a2167ec5ca44733954ce8f74cc21",
      name,
    );
    // Another request, body, status or plugin ID is another proof.
    const want = s.proofOf(token, "GET", target, route, s.utf8Bytes(body));
    for (const [t, r, b] of [
      [target.replace("client=efb", "client=g3000"), route, body],
      [target, route, '{"name":"Other"}'],
      [target, resp(404, { "Skydemonconnect-Plugin": "p1" }), body],
      [target, resp(200, { "Skydemonconnect-Plugin": "updating" }), body],
    ]) {
      assert.notEqual(s.proofOf(token, "GET", t, r, s.utf8Bytes(b)), want);
    }
  }
});

const MAX = 262144;
const PROOF = "Skydemonconnect-Proof";
const URL_ASKED = "http://127.0.0.1:49080/route?plugin=x";

/**
 * An answer with status, body and headers of these values, by name; its
 * reads counts the reads of its body as text, chunks those of chunk bytes
 * each, if given, as a reader streams it, and cancels its cancels.
 */
function answer(status, values, body, chunk) {
  const a = {
    reads: 0,
    chunks: 0,
    cancels: 0,
    ok: status === 200,
    status,
    headers: { get: (h) => (h in values ? values[h] : null) },
    text: () => {
      a.reads++;
      return Promise.resolve(body);
    },
  };
  if (chunk) {
    const bytes = Buffer.from(body, "utf8");
    a.body = {
      getReader: () => {
        let at = 0;
        return {
          read: () => {
            a.chunks++;
            if (at >= bytes.length) {
              return Promise.resolve({ done: true });
            }
            const value = new Uint8Array(bytes.subarray(at, at + chunk));
            at += chunk;
            return Promise.resolve({ done: false, value });
          },
          cancel: () => {
            a.cancels++;
            return Promise.resolve();
          },
        };
      },
      // A body not read is discarded so.
      cancel: () => {
        a.cancels++;
        return Promise.resolve();
      },
    };
  }
  return a;
}

test("fetchProven: no body is read without a proof, or the length of one, but discarded", async () => {
  const net = {};
  const proof = "0".repeat(64);
  for (const [name, s] of Object.entries(
    scripts({ fetch: (...a) => net.fetch(...a) }, TOKEN),
  )) {
    const big = "x".repeat(50 * MAX);
    for (const [what, a] of [
      ["no proof", answer(200, { "Content-Length": "2" }, "{}", 1)],
      [
        "not a proof",
        answer(
          200,
          { [PROOF]: "x".repeat(64), "Content-Length": "2" },
          "{}",
          1,
        ),
      ],
      ["no length", answer(200, { [PROOF]: proof }, big, MAX)],
      ["no length, a 404", answer(404, { [PROOF]: proof }, big, MAX)],
      [
        "a length not a number",
        answer(200, { [PROOF]: proof, "Content-Length": "1e3" }, "{}", 1),
      ],
      [
        "too long, as told",
        answer(
          200,
          { [PROOF]: proof, "Content-Length": String(MAX + 1) },
          big,
          MAX,
        ),
      ],
    ]) {
      net.fetch = () => Promise.resolve(a);
      const got = await s.fetchProven(URL_ASKED);
      assert.deepEqual(
        [got.proven, got.body, a.reads, a.chunks, a.cancels],
        [false, "", 0, 0, 1],
        name + ": " + what,
      );
    }
  }
});

test("fetchProven: a body not read that can't be cancelled aborts the request", async () => {
  const aborted = [];
  class AbortController {
    constructor() {
      this.signal = {};
    }
    abort() {
      aborted.push(true);
    }
  }
  for (const [name, s] of Object.entries(
    scripts(
      {
        AbortController,
        fetch: () =>
          Promise.resolve(answer(200, { "Content-Length": "2" }, "{}")),
      },
      TOKEN,
    ),
  )) {
    aborted.length = 0;
    const got = await s.fetchProven(URL_ASKED);
    assert.deepEqual([got.proven, aborted.length], [false, 1], name);
  }
});

test("fetchProven: the body is read up to its cap, in bytes, streamed where it can be", async () => {
  const net = {};
  for (const [name, s] of Object.entries(
    scripts({ fetch: (...a) => net.fetch(...a) }, TOKEN),
  )) {
    // Proven, as told, in time, but longer than any answer of
    // SkyDemonConnect's: in bytes, of characters within the cap.
    const wide = "Ä".repeat(MAX / 2 + 1);
    let a = answer(200, { "Content-Length": "10" }, wide);
    net.fetch = provenBy(TOKEN, a);
    let got = await s.fetchProven(URL_ASKED);
    assert.equal(got.proven, false, name + ": too long as text");

    // Streamed, chunked past the length told: no more is read once longer.
    a = answer(200, { "Content-Length": "10" }, "x".repeat(10 * MAX), 65536);
    net.fetch = provenBy(TOKEN, a);
    got = await s.fetchProven(URL_ASKED);
    assert.deepEqual(
      [got.proven, got.body, a.chunks, a.cancels],
      [false, "", 5, 1],
      name + ": too long streamed",
    );

    // SkyDemonConnect's, streamed and as text, and a 204 of no length.
    for (const chunk of [3, 0]) {
      a = answer(200, {}, '{"name":"Zürich ✈ 𝄞"}', chunk);
      net.fetch = provenBy(TOKEN, a);
      got = await s.fetchProven(URL_ASKED, { method: "POST" });
      assert.deepEqual(
        [got.proven, got.body],
        [true, '{"name":"Zürich ✈ 𝄞"}'],
        name + ": proven, chunks of " + chunk,
      );
    }
    net.fetch = provenBy(TOKEN, answer(204, {}, ""));
    got = await s.fetchProven(URL_ASKED, { method: "POST" });
    assert.equal(got.proven, true, name + ": 204");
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

test("queryValue: all but RFC 3986's unreserved characters percent-encoded", () => {
  for (const [name, s] of Object.entries(scripts())) {
    assert.equal(s.queryValue("Az09-._~"), "Az09-._~", name);
    assert.equal(
      s.queryValue("it's (off!) * a&b=c/d?e#f%g+h i\nZürich 𝄞"),
      "it%27s%20%28off%21%29%20%2A%20a%26b%3Dc%2Fd%3Fe%23f%25g%2Bh%20i%0A" +
        "Z%C3%BCrich%20%F0%9D%84%9E",
      name,
    );
    // A lone surrogate, which encodeURIComponent throws on, as U+FFFD,
    // as a browser has it.
    assert.equal(
      s.queryValue("a\ud800b\udc00\udc00\ud800"),
      "a%EF%BF%BDb" + "%EF%BF%BD".repeat(3),
      name,
    );
    // Not a string, as a string, as encodeURIComponent has it: a poll
    // with a route's ID amiss still goes out.
    assert.equal(s.queryValue(42), "42", name);
    assert.equal(s.queryValue(undefined), "undefined", name);
  }
});

test("sentAs: a URL as the sim's browser engine sends it, which it leaves as it is", () => {
  for (const [name, s] of Object.entries(scripts())) {
    // Already as sent: unchanged.
    const plain = "http://127.0.0.1:49080/route?plugin=p&setup=a%27b&nonce=ab";
    assert.equal(s.sentAs(plain), plain, name);
    // What a browser encodes, or drops, encoded, in UTF-8, a lone
    // surrogate as U+FFFD, the fragment dropped, and what it leaves left.
    assert.equal(
      s.sentAs(
        "http://127.0.0.1:49080/a b?x=it's \"<>\\^`{|}\t\nZü✈𝄞\ud800!()*%27#frag",
      ),
      "http://127.0.0.1:49080/a%20b?x=it%27s%20%22%3C%3E%5C%5E%60%7B%7C%7D" +
        "%09%0AZ%C3%BC%E2%9C%88%F0%9D%84%9E%EF%BF%BD!()*%27",
      name,
    );
    // A browser's parse, as node's URL is, changes no target sent so,
    // and takes its values as given.
    for (const text of [
      "Cockpit set-up waits for the avionics' power",
      "Cockpit set-up forgot EDSB-EDDS: SkyDemonConnect isn't answering",
      "it's \"<>\\^`{|}\t (x!) *~ Zürich ✈ 𝄞",
    ]) {
      for (const value of [s.queryValue(text), text]) {
        const sent = s.sentAs(
          "http://127.0.0.1:49080/route?plugin=p&setup=" + value,
        );
        const u = new URL(sent);
        assert.equal(u.pathname + u.search, s.targetOf(sent), name + text);
        if (value !== text) {
          assert.equal(u.searchParams.get("setup"), text, name + text);
        }
      }
    }
  }
});
