/**
 * 技能本体
 */
import { lib, game, get, ui, _status } from "noname";
import { qunfangZhaoxiangSkills } from "./zhaoxiang.js";
import { qunfangXiahoushiSkills } from "./xiahoushi.js";
import { qunfangCaiwenjiSkills } from "./caiwenji.js";
import { qunfangLibrarySkills } from "./jingyan_meiyan.js";

const qunfangShoudaoPhases = [
	["phaseJudge", "判定阶段"],
	["phaseDraw", "摸牌阶段"],
	["phaseUse", "出牌阶段"],
	["phaseDiscard", "弃牌阶段"],
];
const qunfangShoudaoPhaseNames = qunfangShoudaoPhases.map((item) => item[0]);

function getShoudaoPhaseName(eventName) {
	const phase = eventName?.replace(/(Before|After|Skipped|Cancelled)$/, "");
	return qunfangShoudaoPhaseNames.includes(phase) ? phase : null;
}

function getShoudaoPhaseFromLink(link) {
	const value = Array.isArray(link) ? link[0] : link;
	if (qunfangShoudaoPhaseNames.includes(value)) return value;
	return qunfangShoudaoPhases.find((item) => item[1] == value)?.[0] || value;
}

function getShoudaoStoredPhases(player) {
	const storage = player.storage.qunfang_shoudao_phases || [];
	const phases = [];
	for (const phase of storage.map(getShoudaoPhaseFromLink)) {
		if (qunfangShoudaoPhaseNames.includes(phase) && !phases.includes(phase)) {
			phases.push(phase);
		}
	}
	if (phases.length != storage.length || phases.some((phase, index) => phase != storage[index])) {
		player.storage.qunfang_shoudao_phases = phases;
	}
	return phases;
}

function getShoudaoPhaseText(phase) {
	return qunfangShoudaoPhases.find((item) => item[0] == phase)?.[1] || get.translation(phase);
}

function addShoudaoRoundSkipped(player, phase) {
	if (!qunfangShoudaoPhaseNames.includes(phase)) return;
	player.storage.qunfang_shoudao_round_skipped ??= [];
	if (!player.storage.qunfang_shoudao_round_skipped.includes(phase)) {
		player.storage.qunfang_shoudao_round_skipped.push(phase);
		player.storage.qunfang_shoudao_round_count = (player.storage.qunfang_shoudao_round_count || 0) + 1;
	}
}

const qunfangFunianFuSkill = "qunfang_funian_fu";

function getFunianFuSource(card) {
	return card?.storage?.qunfang_funian_source;
}

function getFunianFuCards(target, source, suit, filter) {
	return target.getExpansions(qunfangFunianFuSkill).filter((card) => {
		if (source && getFunianFuSource(card) !== source) return false;
		if (suit && get.suit(card, false) !== suit) return false;
		const owner = getFunianFuSource(card);
		return owner?.isIn?.() && (!filter || filter(card, owner));
	});
}

function getFunianUniqueMostTarget(source) {
	let target = null, max = 0, tied = false;
	for (const current of game.filterPlayer()) {
		const count = getFunianFuCards(current, source).length;
		if (count > max) {
			target = current;
			max = count;
			tied = false;
		} else if (count == max && count > 0) {
			tied = true;
		}
	}
	return max > 0 && !tied ? target : null;
}

function hasCardsPutIntoPile(event) {
	if (event.name === "cardsGotoPile") {
		return event.cards?.length > 0;
	}
	if (event.name === "lose") {
		if (event.position === ui.cardPile && event.getlx !== false && event.cards2?.length) {
			return true;
		}
	}
	return game.hasPlayer((target) => {
		return target.hasHistory("lose", (evt) => evt.getParent() === event && evt.position === ui.cardPile && evt.cards2?.length);
	});
}

function isQunfangDamageCard(card) {
	return !!card && (get.tag(card, "damage") || get.is.damageCard?.(card));
}

function getYinjiCard(player) {
	return player.storage.qunfang_yinji_card || "qunfang_yiyi";
}

/** 从 lose 事件向上查找对应的虚拟 useCard */
function findYinjiVirtualUse(loseEvt, user, cardName) {
	let parent = loseEvt.relatedEvent || loseEvt.getParent(1, true);
	while (parent) {
		if (
			parent.name === "useCard" &&
			parent.skill === "qunfang_yinji" &&
			parent.card &&
			get.name(parent.card, user) === cardName
		) {
			return parent;
		}
		if (typeof parent.getParent !== "function") {
			break;
		}
		parent = parent.relatedEvent || parent.getParent(1, true);
	}
	return null;
}

/** 收集单次 lose 事件中该角色失去的牌（手牌/装备/判定/弃置等） */
function collectYinjiLostCards(evt, user) {
	const l = evt.getl?.(user);
	if (!l) {
		return [];
	}
	const cards = [];
	for (const key of ["cards2", "hs", "es", "js"]) {
		if (l[key]?.length) {
			cards.addArray(l[key]);
		}
	}
	return cards;
}

function dedupeCards(cards) {
	const seen = new Set();
	return cards.filter((card) => {
		if (!card?.cardid || seen.has(card.cardid)) {
			return false;
		}
		seen.add(card.cardid);
		return get.position(card, true) !== undefined;
	});
}

/** 收集本次虚拟 useCard 结算过程中失去的牌 */
function collectLoseCardsFromVirtual(user, fromIndex, cardName) {
	const cards = [];
	const history = user.getHistory("lose");
	for (let i = fromIndex; i < history.length; i++) {
		const evt = history[i];
		if (!findYinjiVirtualUse(evt, user, cardName)) {
			continue;
		}
		const list = collectYinjiLostCards(evt, user);
		if (list.length) {
			cards.addArray(list);
		}
	}
	return dedupeCards(cards);
}

function getCardTypes(cards, who) {
	const types = [];
	for (const card of cards) {
		const t = get.type(card, who, false);
		if (t && !types.includes(t)) {
			types.push(t);
		}
	}
	return types;
}

function intersectTypes(cardsA, cardsB, playerA, playerB) {
	const tb = getCardTypes(cardsB, playerB);
	return getCardTypes(cardsA, playerA).filter((t) => tb.includes(t));
}

function canYinjiFollowUse(actor, opponent, card, types) {
	if (!card || get.position(card, true) === undefined) {
		return false;
	}
	if (!types.includes(get.type(card, actor, false))) {
		return false;
	}
	if (get.type(card, actor, false) === "equip" && opponent.canEquip(card, true)) {
		return true;
	}
	const owner = get.owner(card);
	if (owner === actor) {
		if (actor.canUse(card, opponent, false)) {
			return true;
		}
		const info = get.info(card);
		return !!(info?.notarget && lib.filter.cardEnabled(card, actor));
	}
	const pos = get.position(card, true);
	if (pos === "d" || pos === "o") {
		if (actor.canUse(card, opponent, false)) {
			return true;
		}
		const info = get.info(card);
		return !!(info?.notarget && lib.filter.cardEnabled(card, actor));
	}
	if (owner?.isIn?.() && owner !== opponent) {
		const vcard = get.autoViewAs(card);
		return actor.canUse(vcard, opponent, false);
	}
	return false;
}

async function yinjiExecuteLostUse(actor, opponent, card) {
	const type = get.type(card, actor, false);
	if (type === "equip" && opponent.canEquip(card, true)) {
		await equipYinjiLostOn(opponent, card, actor);
		return;
	}
	const owner = get.owner(card);
	const pos = get.position(card, true);
	if (owner === actor) {
		await actor
			.chooseUseTarget(card, true, false, `姻计：对${get.translation(opponent)}使用${get.translation(card)}`)
			.set("filterTarget", (c, p, t) => t === opponent)
			.set("logSkill", "qunfang_yinji");
		return;
	}
	if (pos === "d" || pos === "o") {
		const vcard = get.autoViewAs(card);
		await actor
			.chooseUseTarget(vcard, true, false, `姻计：对${get.translation(opponent)}使用${get.translation(card)}`)
			.set("filterTarget", (c, p, t) => t === opponent)
			.set("logSkill", "qunfang_yinji");
		return;
	}
	if (owner?.isIn?.() && owner !== actor) {
		await actor.gain(card, owner, "giveAuto");
		if (get.owner(card) === actor) {
			await yinjiExecuteLostUse(actor, opponent, card);
		}
	}
}

function isOnEquipZone(who, card) {
	return who.getCards("e").includes(card);
}

async function equipYinjiLostOn(opponent, card, actor) {
	if (isOnEquipZone(opponent, card) || !opponent.canEquip(card, true)) {
		return;
	}
	const owner = get.owner(card);
	if (owner && owner !== opponent && get.position(card, true) === "e") {
		await owner.lose(card, ui.special);
	}
	if (isOnEquipZone(opponent, card) || !opponent.canEquip(card, true)) {
		return;
	}
	await opponent.equip(card);
	game.log(actor, "令", opponent, "装备了", card);
}

async function virtualYinjiCard(user, other, cardName) {
	if (!get.info(cardName)) {
		return false;
	}
	const vcard = get.autoViewAs({ name: cardName, isCard: true });
	if (cardName === "qunfang_yiyi") {
		if (!lib.filter.targetEnabled(vcard, user, user)) {
			return false;
		}
		await user.useCard(vcard, user, false, "qunfang_yinji");
		return true;
	}
	if (!user.hasUseTarget(vcard, false)) {
		return false;
	}
	const useBefore = user.getHistory(
		"useCard",
		(evt) => evt.skill === "qunfang_yinji" && evt.card && get.name(evt.card, user) === cardName,
	).length;
	await user
		.chooseUseTarget(vcard, true, false, `姻计：视为使用一张【${get.translation(cardName)}】`)
		.set("logSkill", "qunfang_yinji");
	const useAfter = user.getHistory(
		"useCard",
		(evt) => evt.skill === "qunfang_yinji" && evt.card && get.name(evt.card, user) === cardName,
	).length;
	return useAfter > useBefore;
}

async function useLostCard(actor, opponent, opponentLost, types, cardName) {
	if (cardName === "qunfang_toulianghuanzhu" && types.includes("equip")) {
		const pool = opponentLost.filter((card) => {
			if (get.type(card, actor, false) !== "equip") {
				return false;
			}
			if (isOnEquipZone(opponent, card)) {
				return false;
			}
			return opponent.canEquip(card, true);
		});
		if (!pool.length) {
			return;
		}
		let card = pool[0];
		if (pool.length > 1) {
			const result = await actor
				.chooseCardButton({
					cards: pool,
					prompt: `姻计：令${get.translation(opponent)}装备一张其因此失去的装备牌`,
					ai(button) {
						return opponent.canEquip(button.link, true) ? 6 - get.equipValue(button.link) : 0;
					},
				})
				.forResult();
			if (!result?.links?.length) {
				return;
			}
			card = result.links[0];
		}
		await equipYinjiLostOn(opponent, card, actor);
		return;
	}
	const pool = opponentLost.filter((card) => canYinjiFollowUse(actor, opponent, card, types));
	if (!pool.length) {
		return;
	}
	const result = await actor
		.chooseCardButton({
			cards: pool,
			prompt: `姻计：对${get.translation(opponent)}使用一张其因此失去的牌`,
			ai(button) {
				const card = button.link;
				if (get.type(card, actor, false) === "equip") {
					return opponent.canEquip(card, true) ? 5 : 0;
				}
				return actor.getUseValue(card, opponent);
			},
		})
		.forResult();
	if (!result?.links?.length) {
		return;
	}
	await yinjiExecuteLostUse(actor, opponent, result.links[0]);
}

function canMingxinGive(useEvt) {
	if (!useEvt?.cards?.length) {
		return false;
	}
	if (get.is.virtualCard?.(useEvt.card)) {
		return false;
	}
	return useEvt.cards.some((c) => get.itemtype(c) === "card");
}

function updateLuanpeiEffectMark(target) {
	const hasEffect = (target.storage.qunfang_luanpei_damage || 0) > 0 || (target.storage.qunfang_luanpei_sha || 0) > 0;
	if (hasEffect) {
		target.addSkill("qunfang_luanpei_effect");
		target.markSkill("qunfang_luanpei_effect");
	} else {
		target.removeSkill("qunfang_luanpei_effect");
	}
}

function addLuanpeiDamage(target, num = 1) {
	target.storage.qunfang_luanpei_damage = (target.storage.qunfang_luanpei_damage || 0) + num;
	target.addTempSkill("qunfang_luanpei_damage", "phaseAfter");
	updateLuanpeiEffectMark(target);
}

function addLuanpeiSha(target, num = 1) {
	target.storage.qunfang_luanpei_sha = (target.storage.qunfang_luanpei_sha || 0) + num;
	target.addTempSkill("qunfang_luanpei_sha", "roundStart");
	updateLuanpeiEffectMark(target);
}

function getLuanpeiStateDescription(storage) {
	return storage
		? "当其他角色/你使用【杀】指定目标后，你可以交给其/弃置至少两张牌，令其/你本回合造成的伤害+1或出牌阶段使用【杀】的次数上限+1直到本轮结束。"
		: "当其他角色/你回复体力后，你可以交给其/弃置至少两张牌，令其/你本回合造成的伤害+1或出牌阶段使用【杀】的次数上限+1直到本轮结束。";
}

function getTongzhengGainTargets(event, player) {
	if (!event?.getg || !event?.getl || !event.getl(player)?.cards2?.length) return [];
	return game
		.filterPlayer((target) => {
			if (target === player) return false;
			const gained = event.getg(target);
			if (!gained?.length) return false;
			if (event.giver === player) return true;
			return event.getl(player).cards2.containsSome(...gained);
		})
		.sortBySeat();
}

function getTongzhengTargets(player) {
	return (player.storage.qunfang_tongzheng_targets || []).filter((target) => target?.isIn?.());
}

function getTongzhengTargetDamage(player) {
	return getTongzhengTargets(player).reduce((sum, target) => {
		let num = 0;
		target.getHistory("sourceDamage", (evt) => {
			if (evt.num > 0) num += evt.num;
		});
		return sum + num;
	}, 0);
}

function getTongzhengSelfDamage(player) {
	let num = 0;
	player.getHistory("sourceDamage", (evt) => {
		if (evt.num > 0) num += evt.num;
	});
	return num;
}

function getTongzhengX(player) {
	return getTongzhengTargetDamage(player) + getTongzhengSelfDamage(player);
}

function updateTongzhengMark(player) {
	if (getTongzhengTargets(player).length || getTongzhengTargetDamage(player) || getTongzhengSelfDamage(player)) {
		player.markSkill("qunfang_tongzheng");
	} else {
		player.unmarkSkill("qunfang_tongzheng");
	}
}

function clearTongzhengStorage(player) {
	player.storage.qunfang_tongzheng_targets = [];
	updateTongzhengMark(player);
}

function canUseTongzhengSameName(player, card) {
	const name = get.name(card, false);
	if (!name) return false;
	return player.hasCard((current) => {
		const currentName = get.name(current, player);
		if (currentName !== "unsure" && currentName !== name) return false;
		return player.hasUseTarget(current, false, false);
	}, "hs");
}

function getJiahongCurrentTarget() {
	return _status.currentPhase?.isIn?.() ? _status.currentPhase : null;
}

function getJiahongTargetSuits(target) {
	return target
		.getCards("h")
		.map((card) => get.suit(card, target))
		.filter((suit) => lib.suit.includes(suit))
		.unique();
}

function getJiahongTrickSuits(name, nature) {
	return lib.card.list
		.filter((card) => {
			if (card[2] !== name) return false;
			if (nature !== undefined) return card[3] === nature;
			return true;
		})
		.map((card) => card[0])
		.filter((suit) => lib.suit.includes(suit))
		.unique();
}

function getJiahongVcardList(event, player) {
	const target = getJiahongCurrentTarget();
	if (!target || typeof event?.filterCard !== "function") return [];
	const targetSuits = getJiahongTargetSuits(target);
	return get.inpileVCardList((info) => {
		const type = info[0];
		const name = info[2];
		const nature = info[3];
		if (type === "basic") {
			const card = get.autoViewAs({ name, nature, isCard: true }, "unsure");
			return event.filterCard(card, player, event);
		}
		if (type !== "trick" && type !== "delay") return false;
		const suits = getJiahongTrickSuits(name, nature);
		if (!suits.length || suits.every((suit) => targetSuits.includes(suit))) return false;
		const card = get.autoViewAs({ name, nature, isCard: true }, "unsure");
		return event.filterCard(card, player, event);
	});
}

async function proceedJiahongFlow(player) {
	const target = getJiahongCurrentTarget();
	if (!target) return null;
	player.addTempSkill("qunfang_jiahong_used", { global: "phaseAfter" });
	await target.draw(2);
	if (target.countCards("h")) {
		await target.showHandcards(`${get.translation(player)}对${get.translation(target)}发动了【嫁纮】`);
	}
	if (getJiahongTargetSuits(target).length >= 4) {
		await player.link(true);
		player.addTempSkill("qunfang_jiahong_blocker", { global: "phaseAfter" });
		return { target, blocked: true };
	}
	const turnResult = await player
		.chooseBool("嫁纮：你可以翻面", "是否翻面？")
		.set("ai", () => true)
		.forResult();
	if (turnResult.bool) {
		await player.turnOver();
	}
	return { target, blocked: false };
}

function getQunfangXunzhongDamagedBy(player) {
	if (!Array.isArray(player.storage.qunfang_xunzhong_damagedBy)) {
		player.storage.qunfang_xunzhong_damagedBy = [];
	}
	return player.storage.qunfang_xunzhong_damagedBy;
}

function getQunfangXunzhongGained(player) {
	if (!Array.isArray(player.storage.qunfang_xunzhong_gained)) {
		player.storage.qunfang_xunzhong_gained = [];
	}
	return player.storage.qunfang_xunzhong_gained;
}

function qunfangXunzhongLostByDiscard(event, target) {
	if (!event?.getl || !event.getl(target)?.cards2?.length) return false;
	if (event.type === "discard") return true;
	if (event.name === "loseAsync") {
		let discarding = false;
		event.checkHistory?.("lose", (evt) => {
			if (evt.type === "discard" && evt.player === target && evt.cards2?.length) {
				discarding = true;
			}
		});
		return discarding;
	}
	return false;
}

function getQunfangXunzhongRoundSourceUsed(player) {
	if (player.storage.qunfang_xunzhong_round_source_used !== true) {
		player.storage.qunfang_xunzhong_round_source_used = false;
	}
	return player.storage.qunfang_xunzhong_round_source_used;
}

function getQunfangHuilieStorage(player) {
	if (!Array.isArray(player.storage.qunfang_huilie_buffed)) {
		player.storage.qunfang_huilie_buffed = [];
	}
	const storage = player.storage.qunfang_huilie_buffed.filter((id) => game.filterPlayer((current) => current.playerid === id).length > 0);
	if (storage.length !== player.storage.qunfang_huilie_buffed.length) {
		player.storage.qunfang_huilie_buffed = storage;
	}
	return player.storage.qunfang_huilie_buffed;
}

function clearQunfangHuilieEffect(player) {
	player.storage.qunfang_huilie_buffed = [];
	player.unmarkSkill?.("qunfang_huilie");
	player.markSkill("qunfang_huilie");
}

function getQunfangHuilieStateText(storage) {
	if (!storage?.length) {
		return "当前没有被【蕙烈】标记的角色";
	}
	return "本轮造成伤害时伤害+1：" + storage.map((id) => get.translation(game.filterPlayer((current) => current.playerid === id)[0] || id)).join("、");
}

function getQunfangHuilieAdjustNum(target) {
	return Math.abs(target.countCards("h") - target.maxHp);
}

async function adjustQunfangHuilieHandToMaxHp(target) {
	const num = target.maxHp - target.countCards("h");
	if (num > 0) {
		await target.draw(num);
		return num;
	}
	if (num < 0) {
		await target.chooseToDiscard("h", -num, true);
		return -num;
	}
	return 0;
}

function getQunfangHuilieChoices(player) {
	const list = [];
	list.push("1.造成伤害并标记增伤");
	list.push("2.令一名角色将手牌调整至体力上限且你摸等量牌");
	list.push("3.你将手牌调整至体力上限并弃置一名角色等量牌");
	return list;
}

function getQunfangHuilieChoiceMap() {
	return {
		"1.造成伤害并标记增伤": 1,
		"2.令一名角色将手牌调整至体力上限且你摸等量牌": 2,
		"3.你将手牌调整至体力上限并弃置一名角色等量牌": 3,
	};
}

function getQunfangHuilieChoiceText(control) {
	switch (getQunfangHuilieChoiceMap()[control]) {
		case 1:
			return "对一名角色造成1点伤害；其于本轮内造成的伤害+1";
		case 2:
			return "令一名角色将手牌调整至体力上限；然后你摸等量的牌";
		case 3:
			return "你将手牌调整至体力上限；然后弃置一名角色等量的牌";
		default:
			return control;
	}
}

function isQunfangXingjuePhaseUsing(player) {
	if (_status.currentPhase !== player) return false;
	if (typeof player.isPhaseUsing === "function") {
		return player.isPhaseUsing();
	}
	return true;
}

function qunfangXingjueHasUsableHandcard(player) {
	return player.getCards("h").some((card) => player.hasUseTarget(card, true, true));
}

function qunfangXingjueCanRecastAll(player) {
	const cards = player.getCards("h");
	return cards.length > 0 && cards.every((card) => player.canRecast(card, player));
}

function qunfangXingjueIsPerfectSquare(num) {
	const root = Math.sqrt(num);
	return Number.isInteger(root);
}

function qunfangXingjueGetGainableSkills(target, player) {
	return game
		.expandSkills(target.getSkills(null, false, false))
		.filter((skill) => {
			if (player.hasSkill(skill, null, null, false)) return false;
			const info = get.info(skill);
			if (!info || info.charlotte || info.zhuSkill || info.juexingji || info.limited || info.dutySkill || info.hiddenSkill) {
				return false;
			}
			return !!get.skillInfoTranslation(skill, player).length;
		})
		.toUniqued();
}

const qunfangFushengEquipSlots = [
	["equip1", "武器栏"],
	["equip2", "防具栏"],
	["equip3", "防御坐骑栏"],
	["equip4", "进攻坐骑栏"],
	["equip5", "宝物栏"],
];

function getQunfangFushengDiscardNames(player) {
	if (!Array.isArray(player.storage.qunfang_fusheng_discarded_names)) {
		player.storage.qunfang_fusheng_discarded_names = [];
	}
	return player.storage.qunfang_fusheng_discarded_names;
}

function getQunfangLostToDiscardCardsFromEvent(event, player) {
	const cards = event.getd?.(player, "cards2")?.slice() || [];
	if (!cards.length && event.getl?.(player)?.cards2?.length) {
		cards.addArray(event.getl(player).cards2);
	}
	const seen = new Set();
	return cards.filter((card) => {
		const key = card?.cardid || card;
		if (!card || seen.has(key)) return false;
		seen.add(key);
		return get.position(card, true) === "d";
	});
}

function getQunfangFushengCountCardsFromEvent(event, player) {
	if (event.name !== "cardsDiscard") {
		return getQunfangLostToDiscardCardsFromEvent(event, player);
	}
	const cards = event.cards?.filterInD("d") || [];
	if (!cards.length) return [];
	const ordering = event.getParent?.();
	if (ordering?.name !== "orderingDiscard") return [];
	const related = ordering.relatedEvent || ordering.getParent?.();
	if (related?.player !== player) return [];
	return player.hasHistory("lose", (evt) => related === (evt.relatedEvent || evt.getParent())) ? cards : [];
}

function getQunfangDiscardedCardsFromEvent(event, player) {
	if (event.name === "cardsDiscard") {
		const cards = getQunfangFushengCountCardsFromEvent(event, player);
		return event.getParent?.()?.name === "orderingDiscard" ? cards : [];
	}
	if (event.type !== "discard") return [];
	return event.getd?.(player, "cards2")?.filter((card) => get.position(card, true) === "d") || [];
}

function addQunfangFushengDiscardHistory(player, cards) {
	if (!cards?.length) return;
	const storage = getQunfangFushengDiscardNames(player);
	for (const card of cards) {
		const name = get.name(card, false);
		if (name && !storage.includes(name)) {
			storage.push(name);
		}
	}
}

function getQunfangFushengDiscardCount(player) {
	return player.storage.qunfang_fusheng_discard_count || 0;
}

function getQunfangFushengCountedIds(player) {
	if (!Array.isArray(player.storage.qunfang_fusheng_counted_ids)) {
		player.storage.qunfang_fusheng_counted_ids = [];
	}
	return player.storage.qunfang_fusheng_counted_ids;
}

function getQunfangFushengCountEventCards(event, player) {
	let cards = [];
	if (event.name === "cardsDiscard") {
		const ordering = event.getParent?.();
		const related = ordering?.relatedEvent || ordering?.getParent?.();
		if (ordering?.name === "orderingDiscard" && related?.player === player && ["useCard", "respond"].includes(related.name)) {
			cards = event.cards?.filterInD("d") || [];
		}
	} else {
		if (event.getlx === false) return [];
		cards = getQunfangLostToDiscardCardsFromEvent(event, player);
	}
	const seen = new Set();
	return cards.filter((card) => {
		const id = card?.cardid;
		if (!id || seen.has(id)) return false;
		seen.add(id);
		return true;
	});
}

function addQunfangFushengCountedIds(player, cards) {
	const countedIds = getQunfangFushengCountedIds(player);
	const added = [];
	for (const card of cards) {
		if (!card?.cardid || countedIds.includes(card.cardid)) continue;
		countedIds.push(card.cardid);
		added.push(card);
	}
	return added;
}

function countQunfangFushengSkills(player) {
	const all = player.getSkills(null, false, false);
	const result = all.filter((skill) => {
		const info = get.info(skill);
		if (!info || info.charlotte) return false;
		if (info.sub || info.equipSkill || info.cardSkill || info.ruleSkill) return false;
		return get.skillCategoriesOf(skill, player).length === 0;
	});
	return result.length;
}

function addQunfangFushengDiscardCount(player, num) {
	if (!num) return 0;
	const current = getQunfangFushengDiscardCount(player) + num;
	player.storage.qunfang_fusheng_discard_count = current;
	return current;
}

function consumeQunfangFushengDiscardCount(player) {
	const maxHp = player.maxHp || 0;
	if (maxHp <= 0) return 0;
	const current = getQunfangFushengDiscardCount(player);
	const next = Math.max(0, current - maxHp);
	player.storage.qunfang_fusheng_discard_count = next;
	return next;
}

function getQunfangEnabledEquipSlots(player) {
	return qunfangFushengEquipSlots.filter(([slot]) => !player.hasDisabledSlot(slot));
}

function isQunfangDisabledEquipSubtype(player, subtype) {
	return !!subtype && player.hasDisabledSlot(subtype);
}

function isQunfangZhenzhiSourceCard(card, player) {
	return get.type(card, player) === "equip" && get.subtypes(card).some((subtype) => isQunfangDisabledEquipSubtype(player, subtype));
}

function getQunfangUnusedOrdinaryTricks(event, player) {
	const used = player
		.getRoundHistory("useCard", (evt) => {
			if (!evt.card) return false;
			if (get.type(evt.card, null, false) !== "trick") return false;
			return get.subtype(evt.card, false) !== "delay";
		})
		.map((evt) => evt.card?.name)
		.filter(Boolean);
	return get.inpileVCardList((info) => {
		if (info[0] !== "trick" || used.includes(info[2])) return false;
		if (!event) return true;
		return event.filterCard(get.autoViewAs({ name: info[2], nature: info[3] }, "unsure"), player, event);
	});
}

function getQunfangFushengUsableCards(event, player) {
	return get.inpileVCardList((info) => {
		if (!["basic", "trick"].includes(info[0])) return false;
		if (!event) return true;
		return event.filterCard(get.autoViewAs({ name: info[2], nature: info[3] }, "unsure"), player, event);
	});
}

function canQunfangFushengUseCard(player, info) {
	return player.hasUseTarget({ name: info[2], nature: info[3], isCard: true }, true, true);
}

function getQunfangFushengSecondModeCards(player) {
	return getQunfangFushengUsableCards(null, player).filter((info) => canQunfangFushengUseCard(player, info));
}

function canQunfangFushengUseSecondMode(player) {
	return getQunfangEnabledEquipSlots(player).length > 0 && getQunfangFushengSecondModeCards(player).length > 0;
}

function getQunfangFushengPrompt(player) {
	return player.storage.qunfang_fusheng
		? "是否发动【浮生】，废除一个装备栏并视为使用一张普通锦囊牌或基本牌，然后加1点体力上限？"
		: `是否发动【浮生】，摸${get.cnNumber(countQunfangFushengSkills(player))}张牌？`;
}

async function resolveQunfangFusheng(player) {
	const secondMode = !!player.storage.qunfang_fusheng;
	if (!secondMode) {
		await player.draw(countQunfangFushengSkills(player));
		player.markSkill("qunfang_fusheng");
		player.changeZhuanhuanji("qunfang_fusheng");
		return true;
	}
	const list = getQunfangFushengSecondModeCards(player);
	if (!list.length) return false;
	const slot = await chooseQunfangDisableEquipSlot(player, "浮生：选择要废除的装备栏");
	if (!slot) return false;
	player.markSkill("qunfang_fusheng");
	player.changeZhuanhuanji("qunfang_fusheng");
	const result = await player
		.chooseButton(["浮生：视为使用一张普通锦囊牌或基本牌", [list, "vcard"]], true)
		.set("ai", (button) => {
			if (get.event().getParent().type !== "phase") return 1;
			return get.player().getUseValue({ name: button.link[2], nature: button.link[3] });
		})
		.forResult();
	if (!result?.bool || !result.links?.length) return false;
	const card = { name: result.links[0][2], nature: result.links[0][3], isCard: true };
	const used = await player.chooseUseTarget(card, true, false, `浮生：视为使用一张【${get.translation(card.name)}】`).forResult();
	if (!used?.bool) return false;
	await player.gainMaxHp();
	return true;
}

async function chooseQunfangDisableEquipSlot(player, prompt) {
	const list = getQunfangEnabledEquipSlots(player);
	if (!list.length) return null;
	if (list.length === 1) {
		await player.disableEquip(list[0][0]);
		return list[0][0];
	}
	const result = await player
		.chooseButton([
			prompt,
			[
				list.map(([slot, text]) => [slot, text]),
				"textbutton",
			],
		])
		.set("ai", (button) => {
			const index = qunfangFushengEquipSlots.findIndex((item) => item[0] === button.link);
			return 5 - index;
		})
		.forResult();
	if (!result?.bool || !result.links?.length) return null;
	await player.disableEquip(result.links[0]);
	return result.links[0];
}

function getQunfangLujuOwners(player) {
	return game.filterPlayer((current) => current.hasSkill("qunfang_luju") && current.isIn());
}

function getQunfangLujuTargets(player) {
	if (!getQunfangLujuOwners(player).length) return [];
	return game.filterPlayer((target) => target.countCards("ej") > 0);
}

function getQunfangLujuFieldCards(target) {
	return target?.getCards?.("ej") || [];
}

function isQunfangXuanshiEntryCard(card) {
	if (!card) return false;
	if (get.is.convertedCard(card) || get.is.virtualCard(card)) return true;
	if (!card.isCard || !Array.isArray(card.cards) || !card.cards.length) return false;
	if (get.is.ordinaryCard(card)) {
		return card.cards[0]?.name !== card.name;
	}
	return true;
}

function getQunfangXuanshiDiscardedEquips(event) {
	const cards = event?.getd?.() || [];
	if (cards.length) {
		return cards.filter((card) => get.type(card, null, false) === "equip");
	}
	if (event.name === "cardsDiscard") {
		return event.cards?.filterInD?.("d")?.filter((card) => get.type(card, null, false) === "equip") || [];
	}
	if (event.name === "lose" && event.position === ui.discardPile) {
		return event.cards?.filterInD?.("d")?.filter((card) => get.type(card, null, false) === "equip") || [];
	}
	return [];
}

function getQunfangDiscardPileSha() {
	return Array.from(ui.discardPile.childNodes || []).filter((card) => get.name(card, false) === "sha");
}

async function qunfangEquipCardToTarget(target, card, source) {
	if (!target?.isIn?.() || !card) return;
	if (target.canEquip(card, true)) {
		await target.equip(card);
		if (source) game.log(source, "将", card, "置入了", target, "的武器栏");
	} else if (get.position(card, true) !== "d") {
		await game.cardsDiscard(card);
	}
}

function getQunfangYuanlieSkills(player) {
	const damagedHp = player.getDamagedHp();
	const list = [];
	if (damagedHp >= 0) list.push("xinfu_duanfa");
	if (damagedHp >= 1) list.push("qunfang_xuebi");
	if (damagedHp >= 2) list.push("liejie");
	if (damagedHp >= 3) list.push("qunfang_zhenzhi");
	return list;
}

export const skills = {
	qunfang_yinji: {
		audio: 2,
		init(player) {
			player.storage.qunfang_yinji_card ??= "qunfang_yiyi";
		},
		getCardName(player) {
			return getYinjiCard(player);
		},
		group: ["qunfang_yinji_recover"],
		subSkill: {
			recover: {
				audio: "qunfang_yinji",
				trigger: { global: "recoverAfter" },
				filter(event, player) {
					if (!event.player || event.player === player || !event.player.isIn()) {
						return false;
					}
					if (!event.num) {
						return false;
					}
					return !player.hasSkill("qunfang_yinji_used");
				},
				async cost(event, trigger, player) {
					event.result = await player
						.chooseBool(get.prompt("qunfang_yinji", trigger.player), `与其依次视为使用一张【${get.translation(getYinjiCard(player))}】`)
						.set("ai", () => {
							const { player, recoverer } = get.event();
							const base = Math.max(0, get.recoverEffect(recoverer, player, player));
							const att = get.attitude(player, recoverer);
							if (att > 0) {
								if (recoverer.countCards("he") >= 2) return base + 0.5;
								return base + 0.2;
							}
							return base + 0.8;
						})
						.set("recoverer", trigger.player)
						.forResult();
				},
				logTarget: "player",
				async content(event, trigger, player) {
					const recoverer = trigger.player;
					const cardName = getYinjiCard(player);
					player.addTempSkill("qunfang_yinji_used", "phaseAfter");

					const h0 = player.getHistory("lose").length;
					const h1 = recoverer.getHistory("lose").length;
					const okPlayer = await virtualYinjiCard(player, recoverer, cardName);
					const okRecoverer = await virtualYinjiCard(recoverer, player, cardName);
					if (!okPlayer || !okRecoverer) {
						return;
					}

					const lostPlayer = collectLoseCardsFromVirtual(player, h0, cardName);
					const lostRecoverer = collectLoseCardsFromVirtual(recoverer, h1, cardName);

					const types = intersectTypes(lostPlayer, lostRecoverer, player, recoverer);
					if (!types.length) {
						return;
					}
					await useLostCard(player, recoverer, lostRecoverer, types, cardName);
					await useLostCard(recoverer, player, lostPlayer, types, cardName);
				},
			},
			used: {
				charlotte: true,
			},
		},
	},
	qunfang_mingxin: {
		audio: 2,
		dutySkill: true,
		init(player) {
			player.storage.qunfang_mingxin_give ??= {};
			player.storage.qunfang_mingxin_damage ??= 0;
			player.storage.qunfang_mingxin_directHit ??= [];
		},
		mod: {
			wuxieRespondable(card, player, target, current) {
				if (player.storage.qunfang_mingxin_directHit?.includes(card)) {
					return false;
				}
			},
		},
		async checkSuccess(player, trigger) {
			if (player.storage.qunfang_mingxin_done) {
				return;
			}
			const give = player.storage.qunfang_mingxin_give || {};
			if (Object.keys(give).some((id) => (give[id] || 0) >= 3)) {
				await game
					.createTrigger("qunfang_mingxinAchieve", "qunfang_mingxin_achieve", player, trigger || get.event())
					.forResult();
			}
		},
		async checkFail(player, trigger) {
			if (player.storage.qunfang_mingxin_done) {
				return;
			}
			if ((player.storage.qunfang_mingxin_damage || 0) >= 3) {
				await game
					.createTrigger("qunfang_mingxinFail", "qunfang_mingxin_fail", player, trigger || get.event())
					.forResult();
			}
		},
		group: [
			"qunfang_mingxin_opt",
			"qunfang_mingxin_damage",
			"qunfang_mingxin_clear",
			"qunfang_mingxin_achieve",
			"qunfang_mingxin_fail",
		],
		subSkill: {
			achieve: {
				audio: "qunfang_mingxin",
				trigger: { player: "qunfang_mingxinAchieve" },
				forced: true,
				skillAnimation: true,
				animationColor: "fire",
				filter(event, player) {
					if (player.storage.qunfang_mingxin_done) {
						return false;
					}
					const give = player.storage.qunfang_mingxin_give || {};
					return Object.keys(give).some((id) => (give[id] || 0) >= 3);
				},
				async content(event, trigger, player) {
					player.storage.qunfang_mingxin_done = true;
					player.awakenSkill("qunfang_mingxin");
					game.log(player, "成功完成使命");
					await player.changeGroup("shu");
					player.changeSkin("qunfang_mingxin", "qunfang_sunshangxiang_shu");
					await player.addSkills("dcsbtuicheng");
					player.storage.qunfang_yinji_card = "tuixinzhifu";
					player.markSkill("qunfang_yinji");
				},
			},
			fail: {
				audio: "qunfang_mingxin",
				trigger: { player: "qunfang_mingxinFail" },
				forced: true,
				skillAnimation: true,
				animationColor: "wood",
				filter(event, player) {
					if (player.storage.qunfang_mingxin_done) {
						return false;
					}
					return (player.storage.qunfang_mingxin_damage || 0) >= 3;
				},
				async content(event, trigger, player) {
					player.storage.qunfang_mingxin_done = true;
					player.awakenSkill("qunfang_mingxin");
					game.log(player, "使命失败");
					await player.changeGroup("wu");
					player.changeSkin("qunfang_mingxin", "qunfang_sunshangxiang_wu");
					await player.addSkills("xiaoji");
					player.storage.qunfang_yinji_card = "qunfang_toulianghuanzhu";
					player.markSkill("qunfang_yinji");
				},
			},
			opt: {
				audio: "qunfang_mingxin",
				trigger: { player: "useCard" },
				filter(event, player) {
					if (player.storage.qunfang_mingxin_done) {
						return false;
					}
					if (event.player !== player) {
						return false;
					}
					const target = event.targets?.[0];
					return event.targets?.length === 1 && target?.isIn();
				},
				logTarget(event) {
					return event.targets?.[0];
				},
				async cost(event, trigger, player) {
					const useEvt = trigger;
					const target = useEvt.targets[0];
					const canGive = canMingxinGive(useEvt);
					const choices = canGive ? ["交给其", "令此牌不可响应", "cancel2"] : ["令此牌不可响应", "cancel2"];
					const result = await player
						.chooseControl(choices)
						.set("prompt", get.prompt("qunfang_mingxin", target))
						.set("ai", () => {
							const { player, target, card, canGive: give } = get.event();
							const att = get.attitude(player, target);
							if (give && att > 0) {
								return "交给其";
							}
							if (card && get.tag(card, "damage")) {
								return "令此牌不可响应";
							}
							return "cancel2";
						})
						.set("target", target)
						.set("card", useEvt.card)
						.set("canGive", canGive)
						.forResult();
					if (result.control === "cancel2") {
						event.result = { bool: false };
					} else {
						event.result = { bool: true, cost_data: result.control };
					}
				},
				async content(event, trigger, player) {
					const useEvt = trigger;
					const target = useEvt.targets[0];
					if (!target?.isIn()) {
						return;
					}
					if (event.cost_data === "交给其") {
						if (!canMingxinGive(useEvt)) {
							return;
						}
						useEvt.cancel();
						const cards = useEvt.cards.filter((c) => get.itemtype(c) === "card");
						if (!cards.length) {
							return;
						}
						await player.give(cards, target);
						const id = target.playerid;
						player.storage.qunfang_mingxin_give[id] = (player.storage.qunfang_mingxin_give[id] || 0) + cards.length;
						await lib.skill.qunfang_mingxin.checkSuccess(player, trigger);
					} else {
						// 不可响应（含不可抵消）：dcquanshi + xinbenxi 选项3
						if (!useEvt.directHit) {
							useEvt.directHit = [];
						}
						useEvt.directHit.addArray(game.players);
						useEvt.nowuxie = true;
						useEvt.customArgs ??= {};
						useEvt.customArgs.default ??= {};
						useEvt.customArgs.default.directHit2 = true;
						player.storage.qunfang_mingxin_directHit.add(useEvt.card);
						useEvt.qunfang_mingxin_unrespond = true;
						game.log(useEvt.card, "不可被响应");
					}
				},
			},
			clear: {
				trigger: { player: "useCardAfter" },
				silent: true,
				forced: true,
				popup: false,
				filter(event, player) {
					return player.storage.qunfang_mingxin_directHit?.includes(event.card);
				},
				content(event, trigger, player) {
					player.storage.qunfang_mingxin_directHit.remove(trigger.card);
				},
			},
			damage: {
				audio: "qunfang_mingxin",
				trigger: { source: "damageSource" },
				forced: true,
				popup: false,
				filter(event, player) {
					if (player.storage.qunfang_mingxin_done) {
						return false;
					}
					const useEvt = event.getParent("useCard");
					return !!useEvt?.qunfang_mingxin_unrespond;
				},
				async content(event, trigger, player) {
					player.storage.qunfang_mingxin_damage = (player.storage.qunfang_mingxin_damage || 0) + (trigger.num || 1);
					await lib.skill.qunfang_mingxin.checkFail(player, trigger);
				},
			},
		},
	},
	qunfang_shoudao: {
		audio: 2,
		mark: true,
		intro: {
			content(storage, player) {
				const chosen = getShoudaoStoredPhases(player);
				return chosen.length ? `已记录：${chosen.map(getShoudaoPhaseText).join("、")}` : "尚未记录阶段";
			},
		},
		init(player) {
			player.storage.qunfang_shoudao_phases ??= [];
			player.storage.qunfang_shoudao_round_skipped ??= [];
			player.storage.qunfang_shoudao_round_drawn ??= [];
			player.storage.qunfang_shoudao_round_executed ??= [];
			player.storage.qunfang_shoudao_round_count ??= 0;
		},
		trigger: {
			player: ["damageEnd", "phaseJudgeBefore", "phaseDrawBefore", "phaseUseBefore", "phaseDiscardBefore"],
			global: "dieAfter",
		},
		direct: true,
		priority: 100,
		filter(event, player) {
			if (player.storage.qunfang_shoudao_force_execute) {
				return false;
			}
			const phase = getShoudaoPhaseName(event.name);
			if (phase) {
				return getShoudaoStoredPhases(player).includes(phase);
			}
			if (event.name == "die" && event.player == player) {
				return false;
			}
			const chosen = getShoudaoStoredPhases(player);
			return qunfangShoudaoPhases.some((item) => !chosen.includes(item[0]));
		},
		async content(event, trigger, player) {
			const skippedPhase = getShoudaoPhaseName(trigger.name);
			if (skippedPhase) {
				game.log(player, "跳过了", `#y${getShoudaoPhaseText(skippedPhase)}`);
				addShoudaoRoundSkipped(player, skippedPhase);
				trigger.cancel();
				return;
			}
			const chosen = getShoudaoStoredPhases(player);
			const available = qunfangShoudaoPhases.filter((item) => !chosen.includes(item[0]));
			if (!available.length) return;
			const controls = available.map((item) => item[1]);
			const choose = await player.chooseControl(controls, "cancel2").set("prompt", "守悼：记录一个未被此技能记录的主要阶段并回复1点体力").set("ai", () => {
				const controls = get.event().controls;
				for (const phase of ["判定阶段", "弃牌阶段", "摸牌阶段", "出牌阶段"]) {
					if (controls.includes(phase)) return phase;
				}
				return "cancel2";
			}).forResult();
			if (choose.control == "cancel2") return;
			const phase = available.find((item) => item[1] == choose.control)?.[0];
			if (!qunfangShoudaoPhaseNames.includes(phase)) return;
			player.logSkill("qunfang_shoudao");
			chosen.add(phase);
			player.storage.qunfang_shoudao_phases = chosen;
			player.markSkill("qunfang_shoudao");
			game.log(player, "记录了", `#y${getShoudaoPhaseText(phase)}`);
			if (player.isDamaged()) {
				await player.recover();
			}
		},
		group: ["qunfang_shoudao_track", "qunfang_shoudao_execute", "qunfang_shoudao_draw", "qunfang_shoudao_reset"],
		subSkill: {
			track: {
				trigger: {
					global: ["phaseAnySkipped", "phaseAnyCancelled"],
				},
				silent: true,
				forced: true,
				popup: false,
				priority: 20,
				async content(event, trigger, player) {
					const phase = getShoudaoPhaseName(event.triggername || trigger.name);
					if (!phase) return;
					if (trigger.player == player) {
						addShoudaoRoundSkipped(player, phase);
					}
				},
			},
			execute: {
				trigger: {
					global: "phaseAnyAfter",
				},
				silent: true,
				forced: true,
				popup: false,
				async content(event, trigger, player) {
					const phase = getShoudaoPhaseName(event.triggername || trigger.name);
					if (!phase) return;
					player.storage.qunfang_shoudao_round_executed ??= [];
					if (trigger.player == player && !player.storage.qunfang_shoudao_round_executed.includes(phase)) {
						player.storage.qunfang_shoudao_round_executed.push(phase);
					}
				},
			},
			draw: {
				trigger: {
					global: ["phaseAnySkipped", "phaseAnyCancelled"],
				},
				direct: true,
				filter(event, player, triggername) {
					const phase = getShoudaoPhaseName(triggername || event.name);
					return phase && !player.storage.qunfang_shoudao_round_drawn?.includes(phase);
				},
				async content(event, trigger, player) {
					const phase = getShoudaoPhaseName(event.triggername || trigger.name);
					if (!phase) return;
					player.storage.qunfang_shoudao_round_drawn ??= [];
					player.storage.qunfang_shoudao_round_drawn.push(phase);
					const result = await player.chooseBool(get.prompt("qunfang_shoudao"), `本轮首次有角色跳过${getShoudaoPhaseText(phase)}，是否摸三张牌？`).set("ai", () => true).forResult();
					if (!result.bool) return;
					player.logSkill("qunfang_shoudao");
					await player.draw(3);
					const num = player.storage.qunfang_shoudao_round_count || 0;
					if (num <= 0 || !player.countCards("he")) return;
					const count = Math.min(num, player.countCards("he"));
					const cardResult = await player.chooseCard(`守悼：将至少${get.cnNumber(num)}张牌置于牌堆顶`, [count, Infinity], "he", true).set("ai", (card) => 6 - get.value(card)).forResult();
					if (cardResult.bool && cardResult.cards?.length) {
						player.$throw(cardResult.cards, 1000);
						game.log(player, "将", cardResult.cards, "置于牌堆顶");
						await player.lose({
							cards: cardResult.cards,
							position: ui.cardPile,
							insert_card: true,
						});
					}
				},
			},
			reset: {
				trigger: { global: "roundStart" },
				silent: true,
				forced: true,
				popup: false,
				content(event, trigger, player) {
					player.storage.qunfang_shoudao_round_skipped = [];
					player.storage.qunfang_shoudao_round_drawn = [];
					player.storage.qunfang_shoudao_round_executed = [];
					player.storage.qunfang_shoudao_round_count = 0;
				},
			},
		},
	},
	qunfang_funian: {
		audio: 2,
		trigger: {
			global: ["loseAfter", "loseAsyncAfter", "cardsGotoPileAfter"],
		},
		direct: true,
		filter(event, player) {
			return hasCardsPutIntoPile(event) && game.hasPlayer((target) => target != player);
		},
		async content(event, trigger, player) {
			const result = await player.chooseBool(get.prompt("qunfang_funian"), "是否进行判定？").set("ai", () => true).forResult();
			if (!result.bool) return;
			player.logSkill("qunfang_funian");
			const judge = await player.judge((card) => {
				const suit = get.suit(card, false);
				return suit == "diamond" || suit == "heart" ? 2 : 0;
			}).forResult();
			const card = judge.card, suit = get.suit(card, false);
			if (!card || (suit != "diamond" && suit != "heart")) return;
			const targetResult = await player.chooseTarget("抚念：将判定牌置于一名其他角色武将牌上，称为“抚”", true, (card, player, target) => target != player).set("ai", (target) => get.attitude(player, target)).forResult();
			if (!targetResult.bool || !targetResult.targets?.length) return;
			const target = targetResult.targets[0];
			card.storage ??= {};
			card.storage.qunfang_funian_source = player;
			const next = target.addToExpansion(card, player, "giveAuto");
			next.gaintag.add(qunfangFunianFuSkill);
			await next;
			target.addSkill(qunfangFunianFuSkill);
			target.markSkill(qunfangFunianFuSkill);
			player.line(target);
			game.log(player, "将", card, "置于", target, "的武将牌上，称为", "#y“抚”");
		},
		group: "qunfang_funian_end",
		subSkill: {
			fu: {
				charlotte: true,
				mark: true,
				marktext: "抚",
				intro: {
					content: "expansion",
					markcount: "expansion",
				},
				onremove(player, skill) {
					const cards = player.getExpansions(skill);
					if (cards.length) {
						player.loseToDiscardpile(cards);
					}
				},
				group: ["qunfang_funian_protect", "qunfang_funian_damage"],
			},
			protect: {
				charlotte: true,
				trigger: { global: "useCardToPlayer" },
				direct: true,
				filter(event, player) {
					if (!isQunfangDamageCard(event.card)) return false;
					if (!event.targets || event.targets.length != 1 || event.targets[0] != player) return false;
					return getFunianFuCards(player, null, "diamond", (card, source) => source != player && event.player.canUse(event.card, source, false)).length > 0;
				},
				async content(event, trigger, player) {
					const cards = getFunianFuCards(player, null, "diamond", (card, source) => source != player && trigger.player.canUse(trigger.card, source, false));
					const result = await player.chooseButton([get.prompt("qunfang_funian"), cards]).set("ai", (button) => {
						const source = getFunianFuSource(button.link);
						return get.effect(source, trigger.card, trigger.player, player) - get.effect(player, trigger.card, trigger.player, player);
					}).forResult();
					if (!result.bool || !result.links?.length) return;
					const card = result.links[0], source = getFunianFuSource(card);
					if (!source?.isIn?.()) return;
					await player.loseToDiscardpile(card);
					if (!player.getExpansions(qunfangFunianFuSkill).length) {
						player.removeSkill(qunfangFunianFuSkill);
					}
					trigger.targets.length = 0;
					if (trigger.getParent().triggeredTargets1) {
						trigger.getParent().triggeredTargets1.length = 0;
					}
					trigger.getParent().targets.push(source);
					player.line(source);
					game.log(player, "移去了", card, "，将", trigger.card, "的目标改为", source);
					await game.delay();
				},
			},
			damage: {
				charlotte: true,
				trigger: { player: "damageBegin3" },
				direct: true,
				filter(event, player) {
					return getFunianFuCards(player, null, "heart", (card, source) => source != player).length > 0;
				},
				async content(event, trigger, player) {
					const cards = getFunianFuCards(player, null, "heart", (card, source) => source != player);
					const result = await player.chooseButton([get.prompt("qunfang_funian"), cards]).set("ai", (button) => {
						const source = getFunianFuSource(button.link);
						return get.damageEffect(source, trigger.source, player, trigger.nature) - get.damageEffect(player, trigger.source, player, trigger.nature);
					}).forResult();
					if (!result.bool || !result.links?.length) return;
					const card = result.links[0], source = getFunianFuSource(card);
					if (!source?.isIn?.()) return;
					await player.loseToDiscardpile(card);
					if (!player.getExpansions(qunfangFunianFuSkill).length) {
						player.removeSkill(qunfangFunianFuSkill);
					}
					trigger.player = source;
					player.line(source);
					game.log(player, "移去了", card, "，将伤害转移给", source);
				},
			},
			end: {
				charlotte: true,
				trigger: { global: "roundEnd" },
				forced: true,
				popup: false,
				filter(event, player) {
					const target = getFunianUniqueMostTarget();
					return !!target && getShoudaoStoredPhases(player).length > 0;
				},
				async content(event, trigger, player) {
					const target = getFunianUniqueMostTarget();
					if (!target?.isIn?.()) return;
					const phases = getShoudaoStoredPhases(player).slice();
					if (!phases.length) return;
					player.logSkill("qunfang_funian", target);
					game.log(target, "按记录顺序执行", "#y守悼", "记录的阶段");
					target.storage.qunfang_shoudao_force_execute = true;
					try {
						for (const phase of phases) {
							if (!target.isIn()) break;
							game.log(target, "执行了", `#y${getShoudaoPhaseText(phase)}`);
							await target[phase]();
						}
					} finally {
						delete target.storage.qunfang_shoudao_force_execute;
					}
				},
			},
		},
	},
	qunfang_jiahong: {
		audio: 2,
		enable: ["chooseToUse", "chooseToRespond"],
		filter(event, player) {
			return !player.hasSkill("qunfang_jiahong_used") && !player.hasSkill("qunfang_jiahong_blocker") && !!getJiahongCurrentTarget() && getJiahongVcardList(event, player).length > 0;
		},
		hiddenCard(player, name) {
			if (!lib.inpile.includes(name)) return false;
			if (player.hasSkill("qunfang_jiahong_used") || player.hasSkill("qunfang_jiahong_blocker") || !getJiahongCurrentTarget()) return false;
			return getJiahongVcardList(_status.event, player).some((info) => info[2] === name);
		},
		chooseButton: {
			dialog(event, player) {
				return ui.create.dialog("嫁纮", [getJiahongVcardList(event, player), "vcard"], "hidden");
			},
			check(button) {
				const player = get.player();
				return player.getUseValue({ name: button.link[2], nature: button.link[3], isCard: true }) + 1;
			},
			backup(links) {
				return {
					audio: "qunfang_jiahong",
					filterCard: () => false,
					selectCard: -1,
					viewAs: { name: links[0][2], nature: links[0][3], isCard: true, storage: { qunfang_jiahong: true } },
					popname: true,
					async precontent(event, trigger, player) {
						const flow = await proceedJiahongFlow(player);
						if (!flow || flow.blocked) {
							const evt = event.getParent();
							evt.goto(0);
							delete evt.openskilldialog;
							return;
						}
						delete event.result.cards;
					},
				};
			},
			prompt(links) {
				return `发动嫁纮，视为${_status.event?.name === "chooseToRespond" ? "打出" : "使用"}${get.translation(links[0][3]) || ""}【${get.translation(links[0][2])}】`;
			},
		},
		subSkill: {
			used: {
				charlotte: true,
				onremove: true,
			},
			blocker: {
				charlotte: true,
				onremove: true,
			},
		},
		ai: {
			order: 8,
			respondSha: true,
			respondShan: true,
			save: true,
			skillTagFilter(player, tag) {
				if (player.hasSkill("qunfang_jiahong_used") || player.hasSkill("qunfang_jiahong_blocker") || !getJiahongCurrentTarget()) return false;
				const list = getJiahongVcardList(_status.event, player);
				if (tag === "respondSha") return list.some((info) => info[2] === "sha");
				if (tag === "respondShan") return list.some((info) => info[2] === "shan");
				if (tag === "save") return list.some((info) => info[2] === "tao");
				return true;
			},
		},
	},
	qunfang_yutiao: {
		audio: 2,
		locked: true,
		trigger: { player: ["turnOverAfter", "linkAfter"] },
		forced: true,
		async content(event, trigger, player) {
			await player.draw();
		},
		group: ["qunfang_yutiao_hit", "qunfang_yutiao_damage", "qunfang_yutiao_recover"],
		subSkill: {
			hit: {
				charlotte: true,
				trigger: { player: "useCard1" },
				forced: true,
				popup: false,
				filter(event, player) {
					return player.isTurnedOver();
				},
				content(event, trigger, player) {
					trigger.directHit.addArray(game.players);
					game.log(trigger.card, "不可被响应");
				},
				ai: { directHit_ai: true },
			},
			damage: {
				charlotte: true,
				trigger: { source: "damageBegin1" },
				forced: true,
				popup: false,
				filter(event, player) {
					return player.isLinked() && !!event.card;
				},
				content(event, trigger, player) {
					trigger.num++;
				},
			},
			recover: {
				charlotte: true,
				trigger: { global: "recoverBegin" },
				forced: true,
				popup: false,
				filter(event, player) {
					return player.isLinked() && event.source === player && !!event.card;
				},
				content(event, trigger, player) {
					trigger.num++;
				},
			},
		},
	},
	qunfang_luanpei: {
		audio: 2,
		zhuanhuanji: true,
		mark: true,
		marktext: "☯",
		intro: {
			content(storage) {
				return getLuanpeiStateDescription(!!storage);
			},
		},
		trigger: {
			global: ["recoverAfter", "useCardToPlayered"],
		},
		direct: true,
		filter(event, player, name) {
			if (!event.player?.isIn?.() || player.countCards("he") < 2) return false;
			const storage = !!player.storage.qunfang_luanpei;
			if (name === "recoverAfter") {
				return !storage;
			}
			return storage && event.card?.name === "sha";
		},
		async content(event, trigger, player) {
			const target = trigger.player;
			const isSelf = target === player;
			const costText = isSelf ? "弃置至少两张牌" : `交给${get.translation(target)}至少两张牌`;
			const result = await player
				.chooseCard(get.prompt(event.name, target), `${costText}，令${isSelf ? "你" : get.translation(target)}获得一项强化`, [2, Infinity], "he")
				.set("ai", (card) => 6 - get.value(card))
				.forResult();
			if (!result.bool || !result.cards?.length) return;
			player.logSkill(event.name, target);
			if (isSelf) {
				await player.discard(result.cards);
			} else {
				await player.give(result.cards, target);
			}
			const controls = ["本回合造成的伤害+1", "出牌阶段使用【杀】的次数上限+1直到本轮结束"];
				const choice = (
					await player
						.chooseControl(controls)
						.set("prompt", "鸾佩：选择一项强化效果")
						.set("ai", () => {
							const { target, player } = get.event();
							if (get.attitude(player, target) > 0) return "出牌阶段使用【杀】的次数上限+1直到本轮结束";
							return "本回合造成的伤害+1";
						})
						.set("target", target)
						.forResult()
				)?.control;
			if (choice === "出牌阶段使用【杀】的次数上限+1直到本轮结束") {
				addLuanpeiSha(target, 1);
			} else {
				addLuanpeiDamage(target, 1);
			}
			player.changeZhuanhuanji(event.name);
		},
		subSkill: {
			effect: {
				charlotte: true,
				mark: true,
				marktext: "鸾",
				intro: {
					content(storage, player) {
						const list = [];
						const damage = player.storage.qunfang_luanpei_damage || 0;
						const sha = player.storage.qunfang_luanpei_sha || 0;
						if (damage > 0) list.push(`本回合造成的伤害+${damage}。`);
						if (sha > 0) list.push(`本轮出牌阶段使用【杀】的次数上限+${sha}。`);
						return list.length ? list.join("<br>") : "未获得强化效果。";
					},
				},
			},
			damage: {
				charlotte: true,
				trigger: { source: "damageBegin1" },
				forced: true,
				popup: false,
				filter(event, player) {
					return (player.storage.qunfang_luanpei_damage || 0) > 0;
				},
				content(event, trigger, player) {
					trigger.num += player.storage.qunfang_luanpei_damage || 0;
				},
				onremove(player) {
					delete player.storage.qunfang_luanpei_damage;
					updateLuanpeiEffectMark(player);
				},
			},
			sha: {
				charlotte: true,
				mod: {
					cardUsable(card, player, num) {
						if (card.name === "sha") return num + (player.storage.qunfang_luanpei_sha || 0);
					},
				},
				onremove(player) {
					delete player.storage.qunfang_luanpei_sha;
					updateLuanpeiEffectMark(player);
				},
			},
		},
	},
	qunfang_tongzheng: {
		audio: 2,
		mark: true,
		marktext: "征",
		intro: {
			content(storage, player) {
				const targets = getTongzhengTargets(player);
				return `获得过你牌的角色：${targets.length ? get.translation(targets) : "无"}；这些角色本回合造成的伤害数：${getTongzhengTargetDamage(player)}；你本回合造成的伤害数：${getTongzhengSelfDamage(player)}`;
			},
		},
		init(player) {
			player.storage.qunfang_tongzheng_targets ??= [];
		},
		group: [
			"qunfang_tongzheng_record",
			"qunfang_tongzheng_damage",
			"qunfang_tongzheng_draw",
			"qunfang_tongzheng_reset",
		],
		trigger: { global: "useCardAfter" },
		direct: true,
		filter(event, player) {
			if (!event.player || event.player === player || !getTongzhengTargets(player).includes(event.player)) return false;
			return canUseTongzhengSameName(player, event.card);
		},
		async content(event, trigger, player) {
			const name = get.name(trigger.card, false);
			const result = await player.chooseBool(get.prompt("qunfang_tongzheng", trigger.player), `是否使用一张${get.translation(name)}？`)
				.set("ai", () => {
					const { player, cardName } = get.event();
					const cards = player.getCards("hs", card => {
						const cn = get.name(card, player);
						return cn === cardName || cn === "unsure";
					});
					const value = cards.length ? Math.min(...cards.map(card => get.value(card, player))) : 9;
					return value > 5 ? 0.3 : 1;
				})
				.set("cardName", name)
				.forResult();
			if (!result.bool) return;
			player.logSkill("qunfang_tongzheng", trigger.player);
			await player
				.chooseToUse(function (card, player, event) {
					const currentName = get.name(card, player);
					if (currentName !== "unsure" && currentName !== get.event().cardName) return false;
					return lib.filter.filterCard.apply(this, arguments);
				}, `同征：你可以使用一张${get.translation(name)}`)
				.set("cardName", name);
		},
		subSkill: {
			record: {
				charlotte: true,
				trigger: { global: ["gainAfter", "loseAsyncAfter"] },
				forced: true,
				popup: false,
				filter(event, player, name, target) {
					return getTongzhengGainTargets(event, player).includes(target);
				},
				getIndex(event, player) {
					return getTongzhengGainTargets(event, player);
				},
				logTarget(event, player, name, target) {
					return target;
				},
				async content(event, trigger, player) {
					const target = event.indexedData;
					player.storage.qunfang_tongzheng_targets ??= [];
					player.storage.qunfang_tongzheng_targets.add(target);
					updateTongzhengMark(player);
				},
			},
			damage: {
				charlotte: true,
				trigger: { player: "damageEnd", source: "damageSource", global: "damageEnd" },
				forced: true,
				popup: false,
				filter(event, player, name) {
					if (name == "damageSource") return event.source === player;
					return !!event.source && (event.source === player || getTongzhengTargets(player).includes(event.source));
				},
				async content(event, trigger, player) {
					updateTongzhengMark(player);
				},
			},
			draw: {
				charlotte: true,
				trigger: { global: "phaseJieshuBegin" },
				direct: true,
				filter(event, player) {
					return player.countCards("h") < getTongzhengX(player);
				},
				async content(event, trigger, player) {
					const x = getTongzhengX(player);
					const num = x - player.countCards("h");
					if (num <= 0) return;
					const result = await player.chooseBool(get.prompt("qunfang_tongzheng"), `是否将手牌摸至${get.cnNumber(x)}张？`).set("ai", () => true).forResult();
					if (!result.bool) return;
					player.logSkill("qunfang_tongzheng");
					await player.draw(num);
				},
			},
			reset: {
				charlotte: true,
				trigger: { global: "phaseAfter" },
				forced: true,
				popup: false,
				async content(event, trigger, player) {
					clearTongzhengStorage(player);
				},
			},
		},
	},
	qunfang_xunzhong: {
		audio: 2,
		locked: true,
		mark: true,
		marktext: "忠",
		derivation: ["dragjiezhong", "dcxunjie"],
		init(player) {
			getQunfangXunzhongDamagedBy(player);
			getQunfangXunzhongGained(player);
			getQunfangXunzhongRoundSourceUsed(player);
			player.removeAdditionalSkill("qunfang_xunzhong");
		},
		intro: {
			content(storage, player) {
				const list = player.storage.qunfang_xunzhong_gained || [];
				const damagedBy = (player.storage.qunfang_xunzhong_damagedBy || []).map((id) => game.filterPlayer((current) => current.playerid === id)[0] || id);
				return (
					"本轮已获得：" +
					(list.length ? list.map((skill) => get.translation(skill)).join("、") : "（无）") +
					"<br>本轮对你造成过伤害的角色：" +
					(damagedBy.length ? damagedBy.map((target) => get.translation(target)).join("、") : "（无）")
				);
			},
		},
		trigger: {
			source: "damageSource",
			global: ["loseAfter", "loseAsyncAfter"],
			player: "damageEnd",
		},
		forced: true,
		filter(event, player, name) {
			switch (name) {
				case "damageSource":
					return event.player && event.player !== player && !getQunfangXunzhongRoundSourceUsed(player);
				case "damageEnd":
					return event.source && event.source !== player;
				default: {
					const damagedBy = player.storage.qunfang_xunzhong_damagedBy || [];
					if (!damagedBy.length) return false;
					return game.hasPlayer((current) => damagedBy.includes(current.playerid) && qunfangXunzhongLostByDiscard(event, current));
				}
			}
		},
		async content(event, trigger, player) {
			switch (event.triggername) {
				case "damageSource":
					player.storage.qunfang_xunzhong_round_source_used = true;
					if (!player.storage.qunfang_xunzhong_gained.includes("dragjiezhong")) {
						player.storage.qunfang_xunzhong_gained.push("dragjiezhong");
					}
					player.addAdditionalSkill("qunfang_xunzhong", player.storage.qunfang_xunzhong_gained.slice());
					player.storage.qunfang_xunzhong_clear_count = Math.max(player.storage.qunfang_xunzhong_clear_count || 0, _status.currentPhase === player ? 2 : 1);
					player.markSkill("qunfang_xunzhong");
					break;
				case "damageEnd":
					if (!Array.isArray(player.storage.qunfang_xunzhong_damagedBy)) {
						player.storage.qunfang_xunzhong_damagedBy = [];
					}
					if (!player.storage.qunfang_xunzhong_damagedBy.includes(trigger.source.playerid)) {
						player.storage.qunfang_xunzhong_damagedBy.push(trigger.source.playerid);
					}
					player.markSkill("qunfang_xunzhong");
					break;
				default:
					if (!player.storage.qunfang_xunzhong_gained.includes("dcxunjie")) {
						player.storage.qunfang_xunzhong_gained.push("dcxunjie");
					}
					player.addAdditionalSkill("qunfang_xunzhong", player.storage.qunfang_xunzhong_gained.slice());
					player.storage.qunfang_xunzhong_clear_count = Math.max(player.storage.qunfang_xunzhong_clear_count || 0, _status.currentPhase === player ? 2 : 1);
					player.markSkill("qunfang_xunzhong");
					break;
			}
		},
		group: ["qunfang_xunzhong_clear", "qunfang_xunzhong_reset"],
		subSkill: {
			clear: {
				charlotte: true,
				trigger: { player: "phaseEnd" },
				forced: true,
				popup: false,
				filter(event, player) {
					return (player.storage.qunfang_xunzhong_clear_count || 0) > 0;
				},
				content(event, trigger, player) {
					player.storage.qunfang_xunzhong_clear_count--;
					if (player.storage.qunfang_xunzhong_clear_count <= 0) {
						player.storage.qunfang_xunzhong_gained = [];
						delete player.storage.qunfang_xunzhong_clear_count;
						player.removeAdditionalSkill("qunfang_xunzhong");
						player.markSkill("qunfang_xunzhong");
					} else {
						player.markSkill("qunfang_xunzhong");
					}
				},
			},
			reset: {
				charlotte: true,
				trigger: { global: "roundStart" },
				forced: true,
				popup: false,
				content(event, trigger, player) {
					player.storage.qunfang_xunzhong_damagedBy = [];
					player.storage.qunfang_xunzhong_round_source_used = false;
					player.markSkill("qunfang_xunzhong");
				},
			},
		},
	},
	qunfang_huilie: {
		audio: 2,
		mark: true,
		marktext: "烈",
		intro: {
			content(storage, player) {
				return getQunfangHuilieStateText(getQunfangHuilieStorage(player));
			},
		},
		trigger: { player: "phaseUseBegin" },
		direct: true,
		filter(event, player) {
			return player.hp > 0;
		},
		async content(event, trigger, player) {
			const maxCount = Math.min(3, Math.max(player.hp, 0));
			let remaining = getQunfangHuilieChoices(player);
			const choiceMap = getQunfangHuilieChoiceMap();
			for (let i = 0; i < maxCount && remaining.length; i++) {
				const dialog = ui.create.dialog(`###蕙烈###请选择第${get.cnNumber(i + 1)}项`, [
					remaining.map((item) => [item, getQunfangHuilieChoiceText(item)]),
					"textbutton",
				]);
				const result = await player
					.chooseButton([1, 1], dialog)
					.set("ai", (button) => {
						const player = get.player();
						switch (getQunfangHuilieChoiceMap()[button.link]) {
							case 1:
								return Math.max(...game.filterPlayer().map((target) => get.damageEffect(target, player, player)), 0);
							case 2:
								return Math.max(...game.filterPlayer().map((target) => get.attitude(player, target) * (1 + getQunfangHuilieAdjustNum(target))), 0);
							case 3:
								return getQunfangHuilieAdjustNum(player) > 0 ? 3 : 0;
							default:
								return 0;
						}
					})
					.forResult();
				const control = result?.links?.[0];
				if (!control) {
					break;
				}
				const index = choiceMap[control];
				remaining = remaining.filter((item) => item !== control);
				switch (index) {
					case 1: {
						const targetResult = await player
							.chooseTarget("蕙烈：选择一名角色，造成1点伤害", true)
							.set("ai", (target) => get.damageEffect(target, get.player(), get.player()))
							.forResult();
						if (!targetResult?.bool || !targetResult.targets?.length) {
							break;
						}
						const target = targetResult.targets[0];
						await target.damage();
						const storage = getQunfangHuilieStorage(player);
						if (!storage.includes(target.playerid)) {
							storage.push(target.playerid);
						}
						player.markSkill("qunfang_huilie");
						break;
					}
					case 2: {
						const targetResult = await player
							.chooseTarget("蕙烈：选择一名角色，将其手牌调整至体力上限", true)
							.set("ai", (target) => get.attitude(get.player(), target) * (1 + getQunfangHuilieAdjustNum(target)))
							.forResult();
						if (!targetResult?.bool || !targetResult.targets?.length) {
							break;
						}
						const target = targetResult.targets[0];
						const num = await adjustQunfangHuilieHandToMaxHp(target);
						if (num > 0) {
							await player.draw(num);
						}
						break;
					}
					case 3: {
						const num = await adjustQunfangHuilieHandToMaxHp(player);
						if (num <= 0) {
							break;
						}
						const targetResult = await player
							.chooseTarget("蕙烈：选择一名角色，弃置其等量牌", true, (card, player, target) => target.countDiscardableCards(player, "he") > 0)
							.set("ai", (target) => -get.attitude(get.player(), target) * Math.min(num, target.countDiscardableCards(get.player(), "he")))
							.forResult();
						if (!targetResult?.bool || !targetResult.targets?.length) {
							break;
						}
						const target = targetResult.targets[0];
						const discardNum = Math.min(num, target.countDiscardableCards(player, "he"));
						if (discardNum > 0) {
							await player.discardPlayerCard(target, "he", discardNum, true);
						}
						break;
					}
				}
			}
		},
		group: ["qunfang_huilie_damage", "qunfang_huilie_round", "qunfang_huilie_die"],
		subSkill: {
			damage: {
				charlotte: true,
				trigger: { global: "damageBegin1" },
				forced: true,
				popup: false,
				filter(event, player) {
					return !!event.source && getQunfangHuilieStorage(player).includes(event.source.playerid);
				},
				content(event, trigger) {
					trigger.num++;
				},
			},
			round: {
				charlotte: true,
				trigger: { global: "roundEnd" },
				forced: true,
				popup: false,
				filter(event, player) {
					return getQunfangHuilieStorage(player).length > 0;
				},
				async content(event, trigger, player) {
					clearQunfangHuilieEffect(player);
				},
			},
			die: {
				charlotte: true,
				trigger: { global: "dieAfter" },
				forced: true,
				popup: false,
				filter(event, player) {
					return getQunfangHuilieStorage(player).includes(event.player.playerid);
				},
				async content(event, trigger, player) {
					player.storage.qunfang_huilie_buffed = getQunfangHuilieStorage(player).filter((id) => id !== trigger.player.playerid);
					if (player.storage.qunfang_huilie_buffed.length) {
						player.markSkill("qunfang_huilie");
					} else {
						clearQunfangHuilieEffect(player);
					}
				},
			},
		},
	},
	qunfang_shilie: {
		audio: 2,
		locked: true,
		init(player) {
			player.storage.qunfang_shilie_opened = false;
		},
		trigger: {
			global: "phaseBefore",
			player: "enterGame",
		},
		forced: true,
		popup: false,
		filter(event, player) {
			if (player.storage.qunfang_shilie_opened) return false;
			if (event.name === "enterGame") return true;
			return game.phaseNumber === 0;
		},
		async content(event, trigger, player) {
			player.storage.qunfang_shilie_opened = true;
			await player.addSkills(["dcsuchou", "twodcspshichou"]);
		},
		group: "qunfang_shilie_draw",
		subSkill: {
			draw: {
				charlotte: true,
				trigger: {
					player: ["loseHpAfter", "loseMaxHpAfter"],
				},
				forced: true,
				popup: false,
				filter(event, player) {
					return player.countCards("h") < player.maxHp;
				},
				async content(event, trigger, player) {
					await player.drawTo(player.maxHp);
				},
			},
		},
	},
	qunfang_xingjue: {
		audio: 2,
		locked: true,
		mark: true,
		marktext: "决",
		init(player) {
			player.storage.qunfang_xingjue_recast_count = 0;
			player.storage.qunfang_xingjue_running = false;
		},
		intro: {
			content(storage, player) {
				return `已重铸${player.storage.qunfang_xingjue_recast_count || 0}次牌`;
			},
		},
		trigger: {
			player: ["phaseUseBegin", "useCardAfter", "gainAfter", "loseAfter"],
		},
		forced: true,
		popup: false,
		filter(event, player) {
			if (player.storage.qunfang_xingjue_running) return false;
			if (!isQunfangXingjuePhaseUsing(player)) return false;
			if (!qunfangXingjueCanRecastAll(player)) return false;
			return !qunfangXingjueHasUsableHandcard(player);
		},
		async content(event, trigger, player) {
			player.storage.qunfang_xingjue_running = true;
			try {
				while (isQunfangXingjuePhaseUsing(player) && qunfangXingjueCanRecastAll(player) && !qunfangXingjueHasUsableHandcard(player)) {
					const cards = player.getCards("h");
					if (!cards.length) break;
					await player.recast(cards);
				}
			} finally {
				player.storage.qunfang_xingjue_running = false;
				player.markSkill("qunfang_xingjue");
			}
		},
		group: ["qunfang_xingjue_count", "qunfang_xingjue_save", "qunfang_xingjue_loot"],
		subSkill: {
			count: {
				charlotte: true,
				trigger: { player: "recastAfter" },
				forced: true,
				popup: false,
				async content(event, trigger, player) {
					player.storage.qunfang_xingjue_recast_count = (player.storage.qunfang_xingjue_recast_count || 0) + 1;
					if (qunfangXingjueIsPerfectSquare(player.storage.qunfang_xingjue_recast_count)) {
						await player.gainMaxHp();
					}
					player.markSkill("qunfang_xingjue");
				},
			},
			save: {
				charlotte: true,
				trigger: { player: "damageBegin4" },
				forced: true,
				popup: false,
				filter(event, player) {
					return event.num > 0 && player.maxHp > 0 && player.hp + player.hujia <= event.num;
				},
				async content(event, trigger, player) {
					await player.loseMaxHp();
					trigger.cancel();
				},
			},
			loot: {
				charlotte: true,
				trigger: { source: "dieAfter" },
				forced: true,
				filter(event, player) {
					return !!event.player && event.player !== player && qunfangXingjueGetGainableSkills(event.player, player).length > 0;
				},
				async content(event, trigger, player) {
					const list = qunfangXingjueGetGainableSkills(trigger.player, player);
					const result = await player
						.chooseButton(["行决：选择获得其一个技能", [list, "skill"]], true)
						.set("ai", (button) => {
							const info = get.info(button.link);
							if (info?.ai?.combo) return 3;
							if (info?.ai?.maixie || info?.ai?.maixie_defend) return 2;
							return get.skillRank(button.link, "inout");
						})
						.forResult();
					if (result?.bool && result.links?.length) {
						await player.addSkills(result.links[0]);
					}
				},
			},
		},
	},
	qunfang_fusheng: {
		audio: 2,
		init(player) {
			player.storage.qunfang_fusheng_discard_count ??= 0;
			player.storage.qunfang_fusheng_counted_ids ??= [];
		},
		zhuanhuanji: true,
		mark: true,
		marktext: "☯",
		intro: {
			content(storage, player) {
				const fn = lib.dynamicTranslate?.qunfang_fusheng;
				if (fn) return fn(player);
				return (
					"转换技，每当你有X张牌失去并进入弃牌堆，或当你进入濒死状态时，" +
					(!storage
						? "你可以摸等同于无标签技能数的牌。"
						: "你可以废除一个装备栏，视为使用一张普通锦囊牌或基本牌，然后加1点体力上限。") +
					`（X为你的体力上限；当前已累计${getQunfangFushengDiscardCount(player)}张）`
				);
			},
		},
		group: ["qunfang_fusheng_history", "qunfang_fusheng_count_record"],
		trigger: {
			player: "dying",
		},
		direct: true,
		filter(event, player) {
			if (!player.isIn()) return false;
			return !player.storage.qunfang_fusheng || canQunfangFushengUseSecondMode(player);
		},
		async cost(event, trigger, player) {
			event.result = await player.chooseBool(get.prompt(event.skill), getQunfangFushengPrompt(player)).set("ai", () => true).forResult();
		},
		async content(event, trigger, player) {
			await resolveQunfangFusheng(player);
		},
		subSkill: {
			history: {
				charlotte: true,
				trigger: { global: ["loseAfter", "loseAsyncAfter", "cardsDiscardAfter"] },
				forced: true,
				popup: false,
				async content(event, trigger, player) {
					const cards = getQunfangDiscardedCardsFromEvent(trigger, player);
					if (cards.length) {
						addQunfangFushengDiscardHistory(player, cards);
					}
					player.markSkill("qunfang_fusheng");
				},
			},
			count_record: {
				charlotte: true,
				trigger: {
					player: "loseAfter",
					global: ["equipAfter", "addJudgeAfter", "gainAfter", "loseAsyncAfter", "addToExpansionAfter", "cardsDiscardAfter"],
				},
				forced: true,
				popup: false,
				silent: true,
				filter(event, player) {
					const cards = getQunfangFushengCountEventCards(event, player).filter((card) => !getQunfangFushengCountedIds(player).includes(card.cardid));
					if (!cards.length) return false;
					event._qunfang_fusheng_count_cards = cards;
					return true;
				},
				async content(event, trigger, player) {
					const cards = addQunfangFushengCountedIds(player, trigger._qunfang_fusheng_count_cards || getQunfangFushengCountEventCards(trigger, player));
					if (!cards.length) return;
					addQunfangFushengDiscardCount(player, cards.length);
					player.markSkill("qunfang_fusheng");
					if (getQunfangFushengDiscardCount(player) < player.maxHp) return;
					if (player.storage.qunfang_fusheng && !canQunfangFushengUseSecondMode(player)) return;
				const result = await player
					.chooseBool(get.prompt("qunfang_fusheng"), getQunfangFushengPrompt(player))
					.set("ai", () => {
						const player = get.player();
						const secondMode = !!player.storage.qunfang_fusheng;
						if (!secondMode) return 1;
						const slots = getQunfangEnabledEquipSlots(player);
						if (slots.length <= 2) return 0.3;
						return 0.8;
					})
					.forResult();
					if (!result?.bool) return;
					consumeQunfangFushengDiscardCount(player);
					await resolveQunfangFusheng(player);
				},
			},
		},
	},
	qunfang_xuebi: {
		audio: 2,
		locked: true,
		trigger: { player: "dying" },
		forced: true,
		filter(event, player) {
			return player.countCards("e") > 0;
		},
		async content(event, trigger, player) {
			const num = player.countDisabledSlot();
			await player.discard(player.getCards("e"));
			if (num > 0) {
				await player.recover(num);
			}
		},
	},
	qunfang_zhenzhi: {
		audio: 2,
		mod: {
			ignoredHandcard(card, player) {
				if (get.position(card) === "h" && isQunfangZhenzhiSourceCard(card, player)) {
					return true;
				}
			},
			cardDiscardable(card, player, name) {
				if (name === "phaseDiscard" && isQunfangZhenzhiSourceCard(card, player)) {
					return false;
				}
			},
		},
		enable: ["chooseToUse", "chooseToRespond"],
		filter(event, player) {
			if (!player.countCards("hes", (card) => isQunfangZhenzhiSourceCard(card, player))) return false;
			return getQunfangUnusedOrdinaryTricks(event, player).length > 0;
		},
		chooseButton: {
			dialog(event, player) {
				return ui.create.dialog("贞志", [getQunfangUnusedOrdinaryTricks(event, player), "vcard"]);
			},
			check(button) {
				if (get.event().getParent().type !== "phase") return 1;
				return get.player().getUseValue({ name: button.link[2], nature: button.link[3] });
			},
			backup(links, player) {
				return {
					audio: "qunfang_zhenzhi",
					popname: true,
					position: "hes",
					filterCard(card, current) {
						return isQunfangZhenzhiSourceCard(card, current);
					},
					check(card) {
						const value = get.value(card);
						if (_status.event.name === "chooseToRespond") {
							return 1 / Math.max(0.1, value);
						}
						return 8 - value;
					},
					viewAs: { name: links[0][2], nature: links[0][3] },
				};
			},
			prompt(links, player) {
				return "将一张对应已废除装备栏副类别的装备牌当作" + (get.translation(links[0][3]) || "") + get.translation(links[0][2]) + "使用或打出";
			},
		},
		hiddenCard(player, name) {
			if (!player.countCards("hes", (card) => isQunfangZhenzhiSourceCard(card, player))) return false;
			return getQunfangUnusedOrdinaryTricks(null, player).some((info) => info[2] === name);
		},
		ai: {
			respondSha: true,
			respondShan: true,
			order: 8,
			result: { player: 1 },
		},
	},
	qunfang_qiaoren_skill: {
		equipSkill: true,
		locked: true,
		trigger: { global: "useCardToTargeted" },
		forced: true,
		priority: -1,
		logTarget: "target",
		filter(event, player) {
			const useEvt = event.getParent();
			return event.player === player && !!event.card && !!event.target?.isIn?.() && useEvt?.targets?.length === 1 && useEvt.targets[0] === event.target && get.type(event.card, null, false) !== "equip";
		},
		async content(event, trigger, player) {
			const target = trigger.target;
			if (!target?.isIn?.()) return;
			let cannotRespond = !target.countCards("he");
			if (!cannotRespond) {
				const result = await target
					.chooseControl(["弃置一张牌", "不可响应此牌"])
					.set("prompt", `俏刃：响应${get.translation(trigger.card)}前请选择一项`)
					.set("ai", () => {
						const { source, card } = get.event();
						if (get.attitude(_status.event.player, source) < 0 && get.value(card, source, "raw") > 4) return "不可响应此牌";
						return "弃置一张牌";
					})
					.set("source", player)
					.set("card", trigger.card)
					.forResult();
				if (result.control === "弃置一张牌") {
					const discard = await target.chooseToDiscard("he", true).forResult();
					if (discard?.bool) return;
				}
				cannotRespond = true;
			}
			if (cannotRespond) {
				const useEvt = trigger.getParent();
				useEvt.customArgs ??= {};
				useEvt.customArgs[target.playerid] ??= {};
				useEvt.customArgs[target.playerid].directHit2 = true;
				useEvt.directHit ??= [];
				useEvt.directHit.add(target);
				game.log(target, "不可响应", trigger.card);
			}
		},
		ai: { directHit_ai: true },
	},
	qunfang_jianqiao: {
		audio: 2,
		locked: true,
		trigger: { global: "phaseBegin" },
		forced: true,
		filter(event, player) {
			return game.hasPlayer((target) => target.isIn());
		},
		async content(event, trigger, player) {
			player.removeSkill("qunfang_jianqiao_sunben");
			player.awakenSkill(event.name);
			player.addSkill("qunfang_jianqiao_sunben");
			player.clearMark("qunfang_jianqiao_sunben", false);
			player.addMark("qunfang_jianqiao_sunben", 3, false);
			const result = await player
				.chooseTarget(`间俏：将一张【俏刃】置入一名角色的武器栏`, true, (card, player, target) => target.isIn())
				.set("ai", (target) => get.attitude(get.player(), target) + (target.countCards("e", { subtype: "equip1" }) ? 0 : 1.5))
				.forResult();
			if (!result?.bool || !result.targets?.length) return;
			const target = result.targets[0];
			player.logSkill("qunfang_jianqiao", target);
			const card = game.createCard2 ? game.createCard2("qunfang_qiaoren", "spade", 1) : game.createCard("qunfang_qiaoren", "spade", 1);
			if (!card) return;
			await qunfangEquipCardToTarget(target, card, player);
		},
		subSkill: {
			sunben: {
				charlotte: true,
				mark: true,
				intro: { content: "还需#次全场造成伤害" },
				trigger: { global: "damageEnd" },
				filter(event) {
					return event.num > 0;
				},
				forced: true,
				popup: false,
				firstDo: true,
				content(event, trigger, player) {
					player.removeMark(event.name, trigger.num, false);
					if (!player.countMark(event.name)) {
						player.removeSkill(event.name);
						if (player.hasSkill("qunfang_jianqiao", null, null, false) && !player.hasSkill("qunfang_jianqiao")) {
							player.popup("间俏");
							player.restoreSkill("qunfang_jianqiao");
							game.log(player, "恢复了技能", "#g【间俏】");
						}
					}
				},
			},
		},
	},
	qunfang_luju: {
		audio: 2,
		global: "qunfang_luju_global",
	},
	qunfang_luju_global: {
		audio: "qunfang_luju",
		sourceSkill: "qunfang_luju",
		enable: "phaseUse",
		usable: 1,
		filter(event, player) {
			return getQunfangLujuOwners(player).length > 0 && game.hasPlayer((target) => getQunfangLujuFieldCards(target).length > 0);
		},
		async content(event, trigger, player) {
			const owners = getQunfangLujuOwners(player);
			if (!owners.length) return;
			let owner = owners[0];
			if (owners.length > 1) {
				const ownerResult = await player
					.chooseTarget("戮局：选择一名拥有“戮局”的角色作为参照", true, (card, player, target) => getQunfangLujuOwners(player).includes(target))
					.set("ai", (target) => -get.attitude(get.player(), target))
					.forResult();
				if (!ownerResult?.bool || !ownerResult.targets?.length) return;
				owner = ownerResult.targets[0];
			}
			const fieldResult = await player
				.chooseTarget("戮局：选择提供场上牌的角色", true, (card, player, target) => getQunfangLujuFieldCards(target).length > 0)
				.set("ai", (target) => -get.attitude(get.player(), target))
				.forResult();
			if (!fieldResult?.bool || !fieldResult.targets?.length) return;
			const fieldTarget = fieldResult.targets[0];
			const cardResult = await player
				.choosePlayerCard(fieldTarget, "ej", true, `戮局：选择${get.translation(fieldTarget)}场上的一张牌`)
				.forResult();
			const material = cardResult?.cards?.[0] || cardResult?.links?.[0];
			if (!cardResult?.bool || !material) return;
			let viewAs;
			if (player.hp > owner.hp) {
				viewAs = "juedou";
			} else if (player.hp < owner.hp) {
				viewAs = "jiedao";
			} else {
				const choice = await player
					.chooseControl(["juedou", "jiedao"])
					.set("choiceList", ["将此牌当【决斗】使用", "将此牌当【借刀杀人】使用"])
					.set("prompt", "戮局：选择视为使用的牌")
					.set("ai", () => "juedou")
					.forResult();
				if (!choice?.control) return;
				viewAs = choice.control;
			}
			const vcard = get.autoViewAs({ name: viewAs }, [material]);
			player.logSkill("qunfang_luju", owner);
			await player.chooseUseTarget(vcard, [material], true, false);
		},
		ai: {
			order: 6,
			result: {
				player(player) {
					return game.hasPlayer((target) => get.attitude(player, target) < 0 && target.isDamaged()) ? 1 : 0;
				},
			},
		},
	},
	qunfang_xuanshi: {
		audio: 2,
		group: ["qunfang_xuanshi_add", "qunfang_xuanshi_sha"],
		subSkill: {
			add: {
				trigger: { global: "useCardToPlayered" },
				direct: true,
				filter(event, player) {
					if (player.hasSkill("qunfang_xuanshi_add_used")) return false;
					if (!event.isFirstTarget || !event.card) return false;
					if (!get.is.convertedCard(event.card) && !get.is.virtualCard(event.card)) return false;
					const useEvt = event.getParent();
					if (!useEvt?.targets?.length) return false;
					return game.hasPlayer((target) => !useEvt.targets.includes(target) && lib.filter.targetEnabled2(useEvt.card, useEvt.player, target));
				},
				async content(event, trigger, player) {
					const result = await player
						.chooseTarget(get.prompt("qunfang_xuanshi"), "为此牌增加一个合法目标并回复1点体力", (card, player, target) => {
							const useEvt = get.event().getTrigger().getParent();
							return !useEvt.targets.includes(target) && lib.filter.targetEnabled2(useEvt.card, useEvt.player, target);
						})
						.set("ai", (target) => {
							const useEvt = get.event().getTrigger().getParent();
							return get.effect(target, useEvt.card, useEvt.player, get.player());
						})
						.forResult();
					if (!result?.bool || !result.targets?.length) return;
					const useEvt = trigger.getParent();
					player.logSkill("qunfang_xuanshi", result.targets);
					player.line(result.targets);
					game.log(result.targets, "成为了", useEvt.card, "的额外目标");
					useEvt.targets.addArray(result.targets);
					player.addTempSkill("qunfang_xuanshi_add_used", "phaseAfter");
					await player.recover();
				},
			},
			sha: {
				trigger: { global: ["loseAfter", "cardsDiscardAfter", "loseAsyncAfter"] },
				direct: true,
				filter(event, player) {
					if (player.hasSkill("qunfang_xuanshi_sha_used")) return false;
					if (!getQunfangXuanshiDiscardedEquips(event).length) return false;
					return getQunfangDiscardPileSha().length > 0 && game.hasPlayer((target) => target.isIn());
				},
				async content(event, trigger, player) {
					const shaList = getQunfangDiscardPileSha();
					if (!shaList.length) return;
					const cardResult = await player
						.chooseButton(["旋势：选择弃牌堆中的一张【杀】", shaList])
						.set("ai", (button) => get.value(button.link))
						.forResult();
					if (!cardResult?.bool || !cardResult.links?.length) return;
					const targetResult = await player
						.chooseTarget("旋势：令一名角色获得此【杀】并回复1点体力", true, (card, player, target) => target.isIn())
						.set("ai", (target) => get.attitude(get.player(), target))
						.forResult();
					if (!targetResult?.bool || !targetResult.targets?.length) return;
					const target = targetResult.targets[0];
					player.logSkill("qunfang_xuanshi", target);
					await target.gain(cardResult.links[0], "gain2");
					player.addTempSkill("qunfang_xuanshi_sha_used", "phaseAfter");
					await player.recover();
				},
			},
			add_used: { charlotte: true },
			sha_used: { charlotte: true },
		},
	},
	qunfang_yuanlie: {
		audio: 2,
		locked: true,
		mark: true,
		marktext: "烈",
		intro: {
			content(storage, player) {
				const list = (storage || []).slice();
				return "当前视为拥有：" + (list.length ? list.map((skill) => get.translation(skill)).join("、") : "（无）");
			},
		},
		init(player, skill) {
			player.storage.qunfang_yuanlie = [];
			player.storage.qunfang_yuanlie_skills = [];
			const list = getQunfangYuanlieSkills(player);
			player.storage.qunfang_yuanlie = list.slice();
			player.storage.qunfang_yuanlie_skills = list.slice();
			const currentSkills = player?.additionalSkills?.[skill];
			if (!currentSkills?.length || !currentSkills.containsAll(...list) || !list.containsAll(...currentSkills)) {
				player.addAdditionalSkill(skill, list);
			}
			player.markSkill(skill);
		},
		onremove(player) {
			player.storage.qunfang_yuanlie = [];
			player.storage.qunfang_yuanlie_skills = [];
			player.removeAdditionalSkills("qunfang_yuanlie");
		},
		trigger: {
			player: ["changeHpAfter", "gainMaxHpAfter", "loseMaxHpAfter"],
		},
		forced: true,
		popup: false,
		async content(event, trigger, player) {
			get.info(event.name).init(player, event.name);
		},
		derivation: ["xinfu_duanfa", "qunfang_xuebi", "liejie", "qunfang_zhenzhi"],
	},
	...qunfangZhaoxiangSkills,
	...qunfangXiahoushiSkills,
	...qunfangCaiwenjiSkills,
	...qunfangLibrarySkills,
};
