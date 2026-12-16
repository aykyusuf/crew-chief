// Run: node --test tests/saver-logic.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ADVISOR_LATER_MS,
  FIVE_HOUR_DEFAULT,
  SEVEN_DAY_DEFAULT,
  advisorOfferAllowed,
  advisorPlan,
  agentCallEffort,
  capEffort,
  crossing,
  formatDuration,
  isEnvFlag,
  modelFamily,
  modelTier,
  parseThresholds,
  tokensLabel,
} from '../hooks/saver-logic.mjs'

test('defaults are the agreed thresholds', () => {
  assert.deepEqual(FIVE_HOUR_DEFAULT, [70, 80, 90])
  assert.deepEqual(SEVEN_DAY_DEFAULT, [50, 75, 85, 90])
})

test('parseThresholds', () => {
  assert.deepEqual(parseThresholds('60, 80,95', [1]), [60, 80, 95])
  assert.deepEqual(parseThresholds('90,70,70', [1]), [70, 90])
  assert.deepEqual(parseThresholds(undefined, [70, 80]), [70, 80])
  assert.deepEqual(parseThresholds('', [70, 80]), [70, 80])
  assert.deepEqual(parseThresholds('abc, 0, 101, -5, 1.5', [70]), [70])
  assert.deepEqual(parseThresholds('abc, 40', [70]), [40])
  const fallback = [70]
  parseThresholds(undefined, fallback).push(1)
  assert.deepEqual(fallback, [70], 'the fallback list is copied, not shared')
})

test('crossing asks once for the highest new threshold and marks the lower ones', () => {
  const seen = new Set()
  let c = crossing(65, [70, 80, 90], seen, 'five|x|')
  assert.equal(c.top, undefined)
  assert.deepEqual(c.crossed, [])
  c = crossing(83, [70, 80, 90], seen, 'five|x|')
  assert.equal(c.top, 80)
  assert.deepEqual(c.crossed, ['five|x|70', 'five|x|80'])
  c.crossed.forEach((k) => seen.add(k))
  assert.equal(crossing(85, [70, 80, 90], seen, 'five|x|').top, undefined)
  assert.equal(crossing(90, [70, 80, 90], seen, 'five|x|').top, 90)
  assert.equal(crossing(83, [70, 80, 90], seen, 'five|y|').top, 80, 'a new window (other key) asks again')
})

test('crossing ignores nonsense', () => {
  assert.deepEqual(crossing(undefined, [70], new Set(), 'k'), { top: undefined, crossed: [] })
  assert.deepEqual(crossing(Number.NaN, [70], new Set(), 'k'), { top: undefined, crossed: [] })
  assert.equal(crossing(100, [70], new Set(), 'k').top, 70)
})

test('modelTier', () => {
  for (const m of ['claude-opus-5-5', 'opus', 'Claude-Opus-4-8', 'fable', 'claude-fable-5-1']) assert.equal(modelTier(m), 'heavy', m)
  for (const m of ['claude-sonnet-5-5', 'sonnet', 'sonnet[1m]']) assert.equal(modelTier(m), 'sonnet', m)
  for (const m of ['claude-haiku-5-5', 'haiku', '', undefined, null, 42]) assert.equal(modelTier(m), 'other', String(m))
})

test('capEffort: Opus and Fable stop at medium', () => {
  for (const effort of ['high', 'xhigh', 'max']) {
    const r = capEffort('claude-opus-5-5', effort)
    assert.deepEqual([r.effort, r.capped, r.from, r.tier], ['medium', true, effort, 'heavy'], effort)
  }
  assert.equal(capEffort('opus', 'medium').capped, false)
  assert.equal(capEffort('opus', 'low').capped, false)
  assert.equal(capEffort('claude-fable-5-1', 'xhigh').effort, 'medium')
})

test('capEffort: Sonnet only loses xhigh and max', () => {
  assert.equal(capEffort('claude-sonnet-5-5', 'xhigh').effort, 'high')
  assert.equal(capEffort('claude-sonnet-5-5', 'max').effort, 'high')
  for (const effort of ['low', 'medium', 'high']) assert.equal(capEffort('claude-sonnet-5-5', effort).capped, false, effort)
})

test('capEffort: Haiku, unknown models, and odd efforts are untouched', () => {
  assert.equal(capEffort('claude-haiku-5-5', 'max').capped, false)
  assert.equal(capEffort('some-other-model', 'xhigh').capped, false)
  assert.equal(capEffort('claude-opus-5-5', undefined).capped, false)
  assert.equal(capEffort('claude-opus-5-5', 8000).capped, false)
  assert.equal(capEffort('claude-opus-5-5', 'ultra').capped, false)
  assert.equal(capEffort('claude-opus-5-5', 8000).effort, 8000)
})

test('formatDuration', () => {
  assert.equal(formatDuration(0), '<1m')
  assert.equal(formatDuration(-5), '<1m')
  assert.equal(formatDuration(undefined), '<1m')
  assert.equal(formatDuration(1), '1m')
  assert.equal(formatDuration(90_000), '2m')
  assert.equal(formatDuration(6_300_000), '1h 45m')
  assert.equal(formatDuration(3_600_000), '1h 0m')
  assert.equal(formatDuration(2 * 86_400_000 + 3 * 3_600_000), '2d 3h')
})

test('formatDuration takes other unit letters', () => {
  const tr = { d: 'g', h: 'sa', m: 'dk', lt: '<1dk' }
  assert.equal(formatDuration(6_300_000, tr), '1sa 45dk')
  assert.equal(formatDuration(2 * 86_400_000 + 3 * 3_600_000, tr), '2g 3sa')
  assert.equal(formatDuration(0, tr), '<1dk')
})

test('tokensLabel', () => {
  assert.equal(tokensLabel(999), '999')
  assert.equal(tokensLabel(150_400), '150k')
  assert.equal(tokensLabel(undefined), '?')
})

test('modelFamily', () => {
  assert.equal(modelFamily('claude-fable-5-1'), 'fable')
  assert.equal(modelFamily('claude-opus-5-5'), 'opus')
  assert.equal(modelFamily('Claude-Sonnet-5-5'), 'sonnet')
  assert.equal(modelFamily('claude-haiku-5-5'), 'haiku')
  for (const m of ['', 'gpt-5', undefined, null, 7]) assert.equal(modelFamily(m), 'other', String(m))
})

test('advisorPlan: Sonnet and Haiku get the usual offer, Opus and Fable the second-opinion one', () => {
  assert.deepEqual(advisorPlan('claude-sonnet-5-5'), { family: 'sonnet', advisor: 'opus', kind: 'standard' })
  assert.deepEqual(advisorPlan('claude-haiku-5-5'), { family: 'haiku', advisor: 'opus', kind: 'standard' })
  assert.deepEqual(advisorPlan('claude-opus-5-5'), { family: 'opus', advisor: 'opus', kind: 'second' })
  assert.deepEqual(advisorPlan('claude-fable-5-1'), { family: 'fable', advisor: 'fable', kind: 'second' })
  assert.equal(advisorPlan('some-other-model'), undefined)
  assert.equal(advisorPlan(undefined), undefined)
})

test('advisorOfferAllowed', () => {
  assert.equal(advisorOfferAllowed(undefined, 1000), true)
  assert.equal(advisorOfferAllowed(null, 1000), true)
  assert.equal(advisorOfferAllowed('never', 1000), false)
  assert.equal(advisorOfferAllowed('answered', 1000), false)
  assert.equal(advisorOfferAllowed('later:5000', 4999), false)
  assert.equal(advisorOfferAllowed('later:5000', 5000), true)
  assert.equal(advisorOfferAllowed('later:junk', 1000), true)
  assert.equal(advisorOfferAllowed('later:' + (1000 + ADVISOR_LATER_MS + 1), 1000), true, 'a pause longer than a week is a clock that moved back')
  assert.equal(advisorOfferAllowed('later:' + (1000 + ADVISOR_LATER_MS), 1000), false)
  assert.equal(advisorOfferAllowed('whatever', 1000), true)
  assert.equal(ADVISOR_LATER_MS, 604_800_000)
})

test('isEnvFlag', () => {
  for (const v of ['1', 'true', 'yes', 'TRUE', ' 1 ']) assert.equal(isEnvFlag(v), true, v)
  for (const v of ['', '0', 'false', 'No', 'off', ' ', undefined, null]) assert.equal(isEnvFlag(v), false, String(v))
})

test('agentCallEffort: Opus agents of the plugin get medium, nothing else is touched', () => {
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:implementer-hard' }), 'medium')
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:reviewer', effort: 'xhigh' }), 'medium')
  assert.equal(agentCallEffort({ subagent_type: 'implementer-hard', effort: 'high' }), 'medium')
  assert.equal(agentCallEffort({ subagent_type: 'general-purpose', model: 'opus' }), 'medium')
  assert.equal(agentCallEffort({ subagent_type: 'general-purpose', model: 'fable', effort: 'max' }), 'medium')
  // already at or below medium, a lower effort is never raised
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:reviewer', effort: 'medium' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:reviewer', effort: 'low' }), undefined)
  // not Opus: Sonnet and Haiku agents, unknown agents, a Sonnet override of an Opus agent
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:implementer' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:scanner' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'Explore' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:reviewer', model: 'sonnet' }), undefined)
  assert.equal(agentCallEffort({}), undefined)
  assert.equal(agentCallEffort(undefined), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:reviewer', effort: 7 }), undefined)
})

// ---- ultra-saver ---------------------------------------------------------------------------------
import { ultraAgentCall } from '../hooks/saver-logic.mjs'

test('ultra: crew-chief heavy agents drop to Sonnet at high without asking', () => {
  assert.deepEqual(ultraAgentCall({ tool: 'Agent', subagent_type: 'crew-chief:implementer-hard' }), { rewrite: { model: 'sonnet', effort: 'high' }, ask: false, tier: 'heavy' })
  assert.deepEqual(ultraAgentCall({ subagent_type: 'reviewer', effort: 'high' }).rewrite, { model: 'sonnet', effort: 'high' })
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:implementer-hard', effort: 'medium' }).rewrite, { model: 'sonnet', effort: 'medium' })
})

test('ultra: a risky review (xhigh/max) or a call naming Opus asks the person first', () => {
  const r = ultraAgentCall({ subagent_type: 'crew-chief:reviewer', effort: 'xhigh' })
  assert.equal(r.ask, true)
  assert.deepEqual(r.rewrite, { model: 'sonnet', effort: 'high' }) // what runs when the answer is no
  assert.equal(ultraAgentCall({ subagent_type: 'general-purpose', model: 'opus' }).ask, true)
  assert.equal(ultraAgentCall({ subagent_type: 'implementer-hard', effort: 'xhigh' }).ask, false) // only reviewers signal risk by effort
})

test('ultra: Sonnet agents are capped at high, Haiku and forks are left alone', () => {
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:implementer', effort: 'max' }).rewrite, { effort: 'high' })
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:implementer' }), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:implementer', effort: 'medium' }), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:scanner', effort: 'low' }), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'fork', model: 'opus' }), undefined)
  assert.equal(ultraAgentCall(null), undefined)
})

test('ultra: ui-implementer is a Sonnet agent even when the main model is Opus', () => {
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:ui-implementer' }, false, 'claude-opus-5-5'), undefined)
  assert.deepEqual(ultraAgentCall({ subagent_type: 'ui-implementer', effort: 'max' }, false, 'claude-opus-5-5').rewrite, { effort: 'high' })
})

test('ultra: an agent with no model of its own follows the main model', () => {
  assert.deepEqual(ultraAgentCall({ subagent_type: 'general-purpose' }, false, 'claude-opus-5-5').rewrite, { model: 'sonnet', effort: 'medium' })
  assert.equal(ultraAgentCall({ subagent_type: 'general-purpose' }, false, 'claude-sonnet-5-5'), undefined)
})

test('ultra: with the standing yes, Opus is left alone', () => {
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:reviewer', effort: 'xhigh' }, true), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'x', model: 'opus' }, true), undefined)
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:implementer', effort: 'xhigh' }, true).rewrite, { effort: 'high' })
})

test('security-reviewer: the plain saver keeps high (only xhigh/max come down); ultra always asks before Sonnet', () => {
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:security-reviewer' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:security-reviewer', effort: 'high' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:security-reviewer', effort: 'xhigh' }), 'high')
  assert.equal(agentCallEffort({ subagent_type: 'security-reviewer', effort: 'max' }), 'high')
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:security-reviewer', model: 'sonnet', effort: 'high' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:reviewer', effort: 'xhigh' }), 'medium') // the plain reviewer is unchanged
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:security-reviewer' }), { rewrite: { model: 'sonnet', effort: 'high' }, ask: true, tier: 'heavy' })
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:security-reviewer', effort: 'xhigh' }), { rewrite: { model: 'sonnet', effort: 'high' }, ask: true, tier: 'heavy' })
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:security-reviewer', effort: 'high' }, true), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:security-reviewer', model: 'sonnet', effort: 'high' }), undefined)
})

test('ultra: ui-designer drops to Sonnet high silently like the other heavy agents; naming Opus asks', () => {
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:ui-designer' }), { rewrite: { model: 'sonnet', effort: 'high' }, ask: false, tier: 'heavy' })
  assert.deepEqual(ultraAgentCall({ subagent_type: 'ui-designer', model: 'opus', effort: 'high' }), { rewrite: { model: 'sonnet', effort: 'high' }, ask: true, tier: 'heavy' })
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:ui-designer', effort: 'xhigh' }).rewrite, { model: 'sonnet', effort: 'high' })
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:ui-designer', model: 'opus', effort: 'high' }, true), undefined) // the standing yes
})

test('ultra: a ui-implementer call that names Opus (the UI model table) asks, and on a no runs on Sonnet at the same effort up to high', () => {
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:ui-implementer', model: 'opus', effort: 'high' }), { rewrite: { model: 'sonnet', effort: 'high' }, ask: true, tier: 'heavy' })
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:ui-implementer', model: 'opus', effort: 'medium' }).rewrite, { model: 'sonnet', effort: 'medium' })
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:ui-implementer', model: 'sonnet', effort: 'high' }), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:ui-implementer', model: 'sonnet', effort: 'medium' }), undefined)
})

test('plain saver: ui-designer, and a ui-implementer call naming Opus, drop above medium to medium; Sonnet UI calls are left alone', () => {
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:ui-designer' }), 'medium')
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:ui-designer', effort: 'high' }), 'medium')
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:ui-implementer', model: 'opus', effort: 'high' }), 'medium')
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:ui-implementer', model: 'opus', effort: 'medium' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:ui-implementer', model: 'sonnet', effort: 'high' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:ui-implementer' }), undefined)
})

test('the saver never rewrites a call to Fable: the only model it ever writes is sonnet, and a Fable call is a heavy one that is asked about', () => {
  const calls = []
  for (const type of ['crew-chief:ui-designer', 'crew-chief:ui-implementer', 'crew-chief:implementer-hard', 'crew-chief:reviewer', 'crew-chief:planner', 'general-purpose', 'crew-chief:deep-reader']) {
    for (const model of [undefined, 'opus', 'fable', 'Fable', 'claude-fable-5-2', 'sonnet', 'haiku']) {
      for (const effort of [undefined, 'low', 'medium', 'high', 'xhigh', 'max']) calls.push({ subagent_type: type, model, effort })
    }
  }
  for (const c of calls) {
    for (const main of [undefined, 'claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5']) {
      const r = ultraAgentCall(c, false, main)
      if (r !== undefined && r.rewrite.model !== undefined) assert.equal(r.rewrite.model, 'sonnet', JSON.stringify(c))
      const eff = agentCallEffort(c)
      assert.ok(eff === undefined || eff === 'medium', JSON.stringify(c))
    }
  }
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:implementer', model: 'fable' }), { rewrite: { model: 'sonnet', effort: 'medium' }, ask: true, tier: 'heavy' })
})

test('ui-scout is a Sonnet agent: untouched by the plain saver, effort capped at high by the ultra-saver, never rewritten to another model', () => {
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:ui-scout' }), undefined)
  assert.equal(agentCallEffort({ subagent_type: 'crew-chief:ui-scout', effort: 'medium' }), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:ui-scout' }), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'ui-scout', effort: 'high' }), undefined)
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:ui-scout', effort: 'xhigh' }), { rewrite: { effort: 'high' }, ask: false, tier: 'sonnet' })
})

test('browser-researcher is a Sonnet agent for the saver (bare and prefixed), not the main session\'s tier', () => {
  for (const type of ['crew-chief:browser-researcher', 'browser-researcher']) {
    assert.equal(ultraAgentCall({ subagent_type: type }, false, 'claude-opus-5-5'), undefined, type)
    assert.equal(ultraAgentCall({ subagent_type: type, effort: 'medium' }, false, 'claude-opus-5-5'), undefined, type)
    assert.deepEqual(ultraAgentCall({ subagent_type: type, effort: 'xhigh' }, false, 'claude-opus-5-5'), { rewrite: { effort: 'high' }, ask: false, tier: 'sonnet' }, type)
  }
})

test('researcher is a Sonnet agent for the saver: effort above high is capped, a heavy model is moved to Sonnet', () => {
  assert.deepEqual(ultraAgentCall({ subagent_type: 'crew-chief:researcher', effort: 'xhigh' }, false), { rewrite: { effort: 'high' }, ask: false, tier: 'sonnet' })
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:researcher' }, false), undefined)
  assert.equal(ultraAgentCall({ subagent_type: 'crew-chief:researcher', model: 'opus' }, false).rewrite.model, 'sonnet')
})
