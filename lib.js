// Sotto mainnet shared constants and pure helpers.
// Addresses and markets were verified on Robinhood Chain 4663 on 2026-12-15.
// No Sotto contract is involved:
// spot orders route to existing Uniswap v3 pools through SwapRouter02.
// All token amounts are BigInt. Floats are used for display only.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SottoLib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CHAIN_ID = 4663;
  var CHAIN_ID_HEX = '0x1237';
  var USDG = { symbol: 'USDG', name: 'Global Dollar', address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', decimals: 6 };
  var QUOTER_V2 = '0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7';
  var SWAP_ROUTER_02 = '0xcaf681a66d020601342297493863e78c959e5cb2';
  var FEE_TIERS = [100, 500, 3000, 10000];
  var DEFAULT_CAP_USDG = 1000;
  var MAX_DEVIATION_BPS = 200; // reject quotes more than 2% from the reference mid
  var DEFAULT_SLIPPAGE_BPS = 50;
  var DEADLINE_SECONDS = 300;
  var TERMS_VERSION = '2026-12-15';
  var REFERENCE_MAX_AGE_MS = 30000;

  // Routable list from live quote testing (both directions, up to the cap).
  // MSTR is deliberately absent: its only usable pool charges 1% and priced
  // about 1.43% from the reference mid at research time.
  var TOKENS = [
    { symbol: 'TSLA',  name: 'Tesla',                 address: '0x322F0929c4625eD5bAd873c95208D54E1c003b2d', decimals: 18, capUsdg: 1000 },
    { symbol: 'AMZN',  name: 'Amazon',                address: '0x12f190a9F9d7D37a250758b26824B97CE941bF54', decimals: 18, capUsdg: 1000 },
    { symbol: 'PLTR',  name: 'Palantir Technologies', address: '0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A', decimals: 18, capUsdg: 1000 },
    { symbol: 'NFLX',  name: 'Netflix',               address: '0xE0444EF8BF4eD74f74FD73686e2ddF4C1c5591E8', decimals: 18, capUsdg: 1000 },
    { symbol: 'AMD',   name: 'AMD',                   address: '0x86923f96303D656E4aa86D9d42D1e57ad2023fdC', decimals: 18, capUsdg: 1000 },
    { symbol: 'AAPL',  name: 'Apple',                 address: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9', decimals: 18, capUsdg: 1000 },
    { symbol: 'NVDA',  name: 'NVIDIA',                address: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', decimals: 18, capUsdg: 1000 },
    { symbol: 'SPY',   name: 'SPDR S&P 500 ETF Trust', address: '0x117cc2133c37B721F49dE2A7a74833232B3B4C0C', decimals: 18, capUsdg: 1000 },
    { symbol: 'QQQ',   name: 'Invesco QQQ',           address: '0xD5f3879160bc7c32ebb4dC785F8a4F505888de68', decimals: 18, capUsdg: 1000 },
    { symbol: 'MSFT',  name: 'Microsoft',             address: '0xe93237C50D904957Cf27E7B1133b510C669c2e74', decimals: 18, capUsdg: 1000 },
    { symbol: 'META',  name: 'Meta Platforms',        address: '0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35', decimals: 18, capUsdg: 1000 },
    { symbol: 'GOOGL', name: 'Alphabet Class A',      address: '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3', decimals: 18, capUsdg: 1000 },
    { symbol: 'AVGO',  name: 'Broadcom',              address: '0x156E175DD063a8cE274C50654eF40e0032b3fbcF', decimals: 18, capUsdg: 1000 },
    { symbol: 'COIN',  name: 'Coinbase',              address: '0x6330D8C3178a418788dF01a47479c0ce7CCF450b', decimals: 18, capUsdg: 500 }
  ];

  var SEL = {
    balanceOf: '0x70a08231', allowance: '0xdd62ed3e', approve: '0x095ea7b3',
    paused: '0x5c975abb', tokenPaused: '0x86c75e74',
    quoteExactInputSingle: '0xc6a5026a', exactInputSingle: '0x04e45aaf',
    multicallDeadline: '0x5ae401dc'
  };

  function isAddress(a) { return typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a); }
  function word(v) { // BigInt / number / address -> one 32-byte ABI word (no 0x)
    var n = typeof v === 'string' && /^0x/.test(v) ? BigInt(v) : BigInt(v);
    if (n < 0n) throw new Error('negative ABI word');
    var h = n.toString(16);
    if (h.length > 64) throw new Error('ABI word overflow');
    return h.padStart(64, '0');
  }
  function encodeBalanceOf(owner) { return SEL.balanceOf + word(owner); }
  function encodeAllowance(owner, spender) { return SEL.allowance + word(owner) + word(spender); }
  function encodeApprove(spender, amount) { return SEL.approve + word(spender) + word(amount); }
  function encodeQuote(tokenIn, tokenOut, amountIn, fee) {
    // quoteExactInputSingle((address,address,uint256,uint24,uint160)) — static tuple, inline
    return SEL.quoteExactInputSingle + word(tokenIn) + word(tokenOut) + word(amountIn) + word(fee) + word(0);
  }
  function encodeExactInputSingle(p) {
    // SwapRouter02 params have no deadline field; sqrtPriceLimitX96 = 0
    return SEL.exactInputSingle + word(p.tokenIn) + word(p.tokenOut) + word(p.fee) +
      word(p.recipient) + word(p.amountIn) + word(p.amountOutMinimum) + word(0);
  }
  function encodeMulticall(deadline, calls) {
    // multicall(uint256, bytes[]) with one or more calls
    var head = word(deadline) + word(64);
    var tails = calls.map(function (c) {
      var hex = c.replace(/^0x/, '');
      if (hex.length % 2) throw new Error('odd-length calldata');
      var bytes = hex.length / 2;
      return word(bytes) + hex + '0'.repeat(((32 - (bytes % 32)) % 32) * 2);
    });
    var offsets = [], at = calls.length * 32;
    tails.forEach(function (t) { offsets.push(word(at)); at += t.length / 2; });
    return SEL.multicallDeadline + head + word(calls.length) + offsets.join('') + tails.join('');
  }
  function decodeUint(hex) {
    if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]+$/.test(hex)) throw new Error('bad uint result');
    return BigInt('0x' + hex.slice(2).slice(0, 64).padStart(64, '0'));
  }
  function decodeBool(hex) { return decodeUint(hex) !== 0n; }

  // "12.345" + decimals -> BigInt, exact. Rejects exponent, sign, excess precision.
  function parseUnits(text, decimals) {
    if (typeof text !== 'string') throw new Error('amount must be text');
    var s = text.trim();
    if (!/^(0|[1-9]\d*)(\.\d+)?$/.test(s)) throw new Error('enter a plain positive amount');
    var parts = s.split('.'), whole = parts[0], frac = parts[1] || '';
    if (frac.length > decimals) throw new Error('too many decimal places (max ' + decimals + ')');
    return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  }
  function formatUnits(value, decimals, maxFrac) {
    var v = BigInt(value), neg = v < 0n; if (neg) v = -v;
    var base = 10n ** BigInt(decimals);
    var whole = (v / base).toString();
    var frac = (v % base).toString().padStart(decimals, '0');
    if (typeof maxFrac === 'number') frac = frac.slice(0, maxFrac);
    frac = frac.replace(/0+$/, '');
    return (neg ? '-' : '') + whole + (frac ? '.' + frac : '');
  }

  // Reference prices are handled at 1e12 scale in BigInt.
  var PRICE_SCALE = 12;
  function parsePrice(text) {
    if (typeof text !== 'string' && typeof text !== 'number') throw new Error('bad price');
    var s = String(text).trim();
    if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('bad price');
    var p = s.split('.');
    return BigInt(p[0]) * 10n ** 12n + BigInt(((p[1] || '') + '0'.repeat(12)).slice(0, 12));
  }
  function midPrice(tokenBid, tokenAsk) {
    var b = parsePrice(tokenBid), a = parsePrice(tokenAsk);
    if (b <= 0n || a < b) throw new Error('unusable reference quote');
    return (b + a) / 2n;
  }
  // Implied USDG per whole stock token, 1e12 scale. USDG has 6 decimals, stocks 18.
  function impliedPrice(side, amountIn, amountOut) {
    if (amountIn <= 0n || amountOut <= 0n) throw new Error('empty quote');
    return side === 'buy' ? (amountIn * 10n ** 24n) / amountOut
                          : (amountOut * 10n ** 24n) / amountIn;
  }
  // Signed deviation of implied from mid, in basis points (Number, display/guard).
  function deviationBps(implied, mid) {
    if (mid <= 0n) throw new Error('bad reference mid');
    return Number(((implied - mid) * 1000000n) / mid) / 100;
  }
  function minOut(quoted, slippageBps) {
    if (!(slippageBps >= 0 && slippageBps <= 500)) throw new Error('slippage out of range');
    var out = (quoted * BigInt(10000 - slippageBps)) / 10000n;
    if (out <= 0n) throw new Error('order is too small to leave a positive minimum received');
    return out;
  }
  // Notional of an order in whole USDG at 1e6 scale (USDG raw units).
  function notionalUsdgRaw(side, amountIn, mid) {
    if (side === 'buy') return amountIn; // already USDG raw
    return (amountIn * mid) / 10n ** 24n; // 18dec token * 1e12 price -> 6dec USDG
  }
  function checkCap(token, side, amountIn, mid) {
    var cap = BigInt(token.capUsdg) * 10n ** 6n;
    if (notionalUsdgRaw(side, amountIn, mid) > cap)
      throw new Error('order exceeds the ' + token.capUsdg + ' USDG per-order cap for ' + token.symbol);
  }
  // Pick the best quote that passes the deviation guard. quotes: [{fee, amountOut|null}]
  function pickQuote(quotes, side, amountIn, mid) {
    var usable = quotes.filter(function (q) { return q.amountOut && q.amountOut > 0n; })
      .map(function (q) {
        var imp = impliedPrice(side, amountIn, q.amountOut);
        return { fee: q.fee, amountOut: q.amountOut, implied: imp, deviationBps: deviationBps(imp, mid) };
      });
    if (!usable.length) throw new Error('no Uniswap v3 pool quoted this order');
    var passing = usable.filter(function (q) { return Math.abs(q.deviationBps) <= MAX_DEVIATION_BPS; });
    if (!passing.length) {
      var best = usable.slice().sort(function (a, b) { return Math.abs(a.deviationBps) - Math.abs(b.deviationBps); })[0];
      throw new Error('best pool quote is ' + (best.deviationBps / 100).toFixed(2) +
        '% from the reference mid; orders more than 2% away are refused');
    }
    return passing.sort(function (a, b) { return a.amountOut < b.amountOut ? 1 : a.amountOut > b.amountOut ? -1 : 0; })[0];
  }

  // Age of a reference quote without trusting the browser clock against the
  // server clock: how old the quote already was when the server sent it,
  // plus how long this page has held the response. null = unusable stamps.
  // fetchedAt is when our server fetched the quote; the upstream
  // generatedAt is upstream server time, not quote time, so it is not used.
  function referenceAgeMs(now, receivedAt, serverTime, fetchedAt) {
    var st = Date.parse(serverTime), ft = Date.parse(fetchedAt);
    if (!isFinite(now) || !isFinite(receivedAt) || !isFinite(st) || !isFinite(ft)) return null;
    var age = (st - ft) + (now - receivedAt);
    return age < 0 ? null : age;
  }

  return {
    CHAIN_ID: CHAIN_ID, CHAIN_ID_HEX: CHAIN_ID_HEX, USDG: USDG, TOKENS: TOKENS,
    QUOTER_V2: QUOTER_V2, SWAP_ROUTER_02: SWAP_ROUTER_02, FEE_TIERS: FEE_TIERS,
    DEFAULT_CAP_USDG: DEFAULT_CAP_USDG, MAX_DEVIATION_BPS: MAX_DEVIATION_BPS,
    DEFAULT_SLIPPAGE_BPS: DEFAULT_SLIPPAGE_BPS, DEADLINE_SECONDS: DEADLINE_SECONDS,
    SEL: SEL, PRICE_SCALE: PRICE_SCALE, isAddress: isAddress, word: word,
    encodeBalanceOf: encodeBalanceOf, encodeAllowance: encodeAllowance, encodeApprove: encodeApprove,
    encodeQuote: encodeQuote, encodeExactInputSingle: encodeExactInputSingle,
    encodeMulticall: encodeMulticall, decodeUint: decodeUint, decodeBool: decodeBool,
    parseUnits: parseUnits, formatUnits: formatUnits, parsePrice: parsePrice, midPrice: midPrice,
    impliedPrice: impliedPrice, deviationBps: deviationBps, minOut: minOut,
    notionalUsdgRaw: notionalUsdgRaw, checkCap: checkCap, pickQuote: pickQuote,
    TERMS_VERSION: TERMS_VERSION, REFERENCE_MAX_AGE_MS: REFERENCE_MAX_AGE_MS,
    referenceAgeMs: referenceAgeMs
  };
});
