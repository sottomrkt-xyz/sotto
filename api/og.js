// GET /api/og: the 1200x630 share image used by link previews (X, Telegram,
// WhatsApp, Discord). Rendered on the edge from text only; no market data.
import { ImageResponse } from '@vercel/og';

export const config = { runtime: 'edge' };

const h = (type, style, children) => ({ type, props: { style, children } });

async function serifFont() {
  try {
    const css = await (await fetch('https://fonts.googleapis.com/css2?family=Geist:wght@400;600', {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 6.1) AppleWebKit/534 (KHTML, like Gecko)' },
    })).text();
    const urls = [...css.matchAll(/src: url\((.+?)\) format\('(?:truetype|opentype|woff)'\)/g)].map((m) => m[1]);
    if (urls.length < 2) return [];
    const [regular, italic] = await Promise.all(urls.slice(0, 2).map((u) => fetch(u).then((r) => r.arrayBuffer())));
    return [
      { name: 'Geist', data: regular, style: 'normal', weight: 400 },
      { name: 'Geist', data: italic, style: 'normal', weight: 600 },
    ];
  } catch (e) { return []; }
}

const TICKERS = [['TSLA', '#e5484d'], ['AAPL', '#8e9296'], ['NVDA', '#5f9a00'], ['AMZN', '#f0a020'], ['META', '#0866ff'], ['SPY', '#c8102e']];

export default async function handler() {
  const fonts = await serifFont();
  const serif = fonts.length ? 'Geist' : 'sans-serif';
  const mark = {
    type: 'svg', props: { width: 44, height: 44, viewBox: '0 0 32 32', children: [
      { type: 'rect', props: { x: 2.2, y: 2.2, width: 27.6, height: 27.6, rx: 8, fill: 'none', stroke: '#111110', strokeWidth: 2.4 } },
      { type: 'rect', props: { x: 13.5, y: 13.5, width: 10.5, height: 10.5, rx: 2.6, fill: '#111110' } },
    ] },
  };
  const chips = TICKERS.map(([t, c]) => h('div', {
    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 18px 10px 12px', borderRadius: 999,
    background: '#ffffff', border: '2px solid #e1ded6', fontSize: 22, fontWeight: 600, color: '#111110',
  }, [h('div', { width: 16, height: 16, borderRadius: 999, background: c }, ''), t]));
  chips.push(h('div', { display: 'flex', alignItems: 'center', padding: '10px 6px', fontSize: 22, color: '#56544f' }, '+8 more'));

  const tree = h('div', {
    width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
    padding: '64px 76px', fontFamily: serif, background: 'linear-gradient(135deg, #f6f5f1 0%, #f6f5f1 55%, #e9ecfb 100%)', color: '#111110',
  }, [
    h('div', { display: 'flex', alignItems: 'center', justifyContent: 'space-between' }, [
      h('div', { display: 'flex', alignItems: 'center', gap: 14, fontSize: 40, fontWeight: 700, letterSpacing: -1.5 }, [mark, 'sotto']),
      h('div', { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 22px', borderRadius: 999, background: '#ffffff',
        border: '2px solid #e1ded6', fontSize: 20, letterSpacing: 2, color: '#56544f' },
        [h('div', { width: 12, height: 12, borderRadius: 999, background: '#0f7f58' }, ''), 'MAINNET · ROBINHOOD CHAIN']),
    ]),
    h('div', { display: 'flex', flexDirection: 'column' }, [
      h('div', { display: 'flex', fontFamily: serif, fontWeight: 600, fontSize: 104, lineHeight: 1, letterSpacing: -5 }, [
        h('span', {}, 'Stock &'), h('span', { color: '#2a44d6', marginLeft: 26 }, 'Token markets'),
      ]),
      h('div', { display: 'flex', fontSize: 30, color: '#56544f', marginTop: 26, maxWidth: 900, lineHeight: 1.35 },
        'Trade 14 Robinhood stock tokens against USDG from your own wallet, routed through Uniswap v3.'),
    ]),
    h('div', { display: 'flex', alignItems: 'center', justifyContent: 'space-between' }, [
      h('div', { display: 'flex', flexWrap: 'wrap', gap: 10, maxWidth: 860 }, chips),
      h('div', { display: 'flex', fontSize: 24, color: '#6b6a66' }, 'sottomrkt.xyz'),
    ]),
  ]);

  return new ImageResponse(tree, {
    width: 1200, height: 630, fonts: fonts.length ? fonts : undefined,
    headers: { 'cache-control': 'public, max-age=86400, s-maxage=86400' },
  });
}
