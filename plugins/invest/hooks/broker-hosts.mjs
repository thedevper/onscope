#!/usr/bin/env node
// PreToolUse on Bash and WebFetch: the "no orders" line as a hard guard. A command or URL that names a known broker
// or trading API host is stopped; a subdomain of a listed host counts too. The list is the order-taking API hosts of
// common brokers and exchanges, plus the config's "brokerHosts". Checked on 2026-11-22: api.schwabapi.com (Schwab
// Trader API docs) and api.tastyworks.com with its api.cert sandbox (tastytrade developer docs); the others are from
// the brokers' public API docs as last known and may change, so the config extends the list.
// It is one layer, not the whole line: it reads the host as written in the command or URL, so a host built at run time
// (a variable, a script file run later) is not seen. The skills' "no orders" rule and the review question stay on.
import { loadConfig } from '../scripts/lib/config.mjs';
import { decodeUrl, deny, input } from './lib.mjs';

const HOSTS = [
  'api.alpaca.markets', 'paper-api.alpaca.markets', 'broker-api.alpaca.markets', 'broker-api.sandbox.alpaca.markets',
  'api.tradier.com', 'sandbox.tradier.com',
  'api.schwabapi.com', 'api.tdameritrade.com',
  'api.ibkr.com',
  'api.tastyworks.com', 'api.cert.tastyworks.com', 'api.tastytrade.com',
  'api.etrade.com', 'apisb.etrade.com',
  'api.robinhood.com',
  'api.public.com',
  'api.webull.com',
  'api-fxtrade.oanda.com', 'api-fxpractice.oanda.com',
  'api.coinbase.com', 'api.exchange.coinbase.com',
  'api.kraken.com', 'futures.kraken.com',
  'api.binance.com', 'fapi.binance.com', 'testnet.binance.vision',
  'api.gemini.com', 'api.okx.com', 'api.bybit.com',
  'api.bitkub.com',
  'open-api.settrade.com',
];

const ev = input();
if (!ev) deny('invest: this hook cannot read its input, so it cannot tell whether the call names a broker; try again');
const cfg = loadConfig();
// A config that cannot be read still leaves the built-in list on: this guard never needs the config to stop an order.
// A config entry may be written as a URL or a wildcard (https://api.example.test/v1, *.example.test): the bare host is kept.
const bare = (h) => h.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^[^/@]*@/, '').replace(/^\*\./, '').replace(/[/:?#].*$/, '').replace(/\.$/, '');
const hosts = [...HOSTS, ...(cfg.config.brokerHosts ?? [])].map(bare).filter(Boolean);
const ti = ev.tool_input ?? {};
const raw = String(ev.tool_name === 'WebFetch' ? ti.url ?? '' : ti.command ?? '');
const text = `${raw}\n${decodeUrl(raw)}`.toLowerCase();
const named = text.match(/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/g) ?? [];
const hit = hosts.find((h) => named.some((n) => n === h || n.endsWith(`.${h}`)));
if (hit) deny(`invest: ${hit} is a broker or trading API host. This plugin never places, changes or reads orders or accounts at a broker: scenarios and probabilities only.`);
