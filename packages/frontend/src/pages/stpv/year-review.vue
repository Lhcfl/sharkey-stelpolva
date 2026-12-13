<!--
SPDX-FileCopyrightText: Linca
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkStickyContainer>
	<template #header><MkPageHeader :actions="headerActions"/></template>

	<div class="_spacer" style="--MI_SPACER-w: 1000px; --MI_SPACER-max: 20px;">
		<div :class="[$style.root, { [$style.privacy]: privacy }]">

			<div v-if="loading" :class="$style.loadingWrap">
				<MkLoading/>
			</div>

			<!-- 还没生成 -->
			<div v-else-if="state === 'none'" :class="[$style.card, $style.center]">
				<i class="ph-sparkle ph-bold ph-2x" :class="$style.iconBig"></i>
				<div :class="$style.headline">{{ i18n.tsx.stpvYearReview.notGeneratedTitle({ year: targetYear }) }}</div>
				<div :class="$style.muted">{{ i18n.ts.stpvYearReview.notGeneratedBody }}</div>
				<div :class="$style.actions" style="margin-top: 6px;">
					<MkButton primary :disabled="starting" @click="startGenerate">
						<i class="ph-sparkle ph-bold ph-lg"></i>{{ i18n.ts.stpvYearReview.notGeneratedStart }}
					</MkButton>
				</div>
			</div>

			<!-- 生成中 -->
			<div v-else-if="state === 'pending'" :class="[$style.card, $style.center]">
				<div :class="$style.spinner"></div>
				<div :class="$style.headline">{{ i18n.ts.stpvYearReview.pendingTitle }}</div>
				<div :class="$style.muted">{{ i18n.tsx.stpvYearReview.pendingBody({ count: queued }) }}</div>
			</div>

			<!-- 失败 -->
			<div v-else-if="state === 'error'" :class="[$style.card, $style.center]">
				<i class="ph-warning ph-bold ph-2x" :class="$style.iconBig"></i>
				<div :class="$style.headline">{{ i18n.ts.stpvYearReview.failedTitle }}</div>
				<div :class="$style.muted">{{ i18n.ts.stpvYearReview.failedBody }}</div>
			</div>

			<!-- 活动已结束 -->
			<div v-else-if="state === 'closed'" :class="[$style.card, $style.center]">
				<i class="ph-sparkle ph-bold ph-2x" :class="$style.iconBig"></i>
				<div :class="$style.headline">{{ i18n.tsx.stpvYearReview.closedTitle({ year: closedYear }) }}</div>
				<div :class="[$style.muted, $style.preWrap]">{{ i18n.tsx.stpvYearReview.closedBody({ nextOpen: nextOpen, nextYear: nextOpenYear }) }}</div>
			</div>

			<!-- 结果 -->
			<template v-else-if="data">
				<div v-if="privacy" :class="$style.privacyBanner">
					<i class="ph-eye-slash ph-bold"></i>
					<span>{{ i18n.ts.stpvYearReview.privacyBanner }}</span>
				</div>

				<div :class="$style.periodBar">
					<span :class="$style.periodLabel">{{ i18n.ts.stpvYearReview.period }}</span>
					<b>{{ fmtDateTime(data.period.start) }}</b>
					<span>～</span>
					<b>{{ fmtDateTime(data.period.end) }}</b>
					<span :class="$style.periodMeta">{{ tzText }} · {{ i18n.tsx.stpvYearReview.periodGeneratedAt({ date: fmtDateTime(data.period.generatedAt) }) }}</span>
				</div>

				<!-- 这一年你留下了 -->
				<section :class="$style.section">
					<div :class="$style.sectionHead">
						<span :class="$style.sectionTitle">{{ i18n.ts.stpvYearReview.overviewTitle }}</span>
					</div>
					<div :class="$style.hero">
						<div :class="[$style.card, $style.heroCard, $style.heroAccent]">
							<div :class="$style.heroNum">{{ nf.format(data.totals.notes) }}</div>
							<div :class="$style.heroCap">{{ i18n.ts.stpvYearReview.overviewNotes }}</div>
						</div>
						<div :class="[$style.card, $style.heroCard]">
							<div :class="$style.heroNum">{{ charsDisplay.value }}<span :class="$style.heroUnit">{{ charsDisplay.unit }}</span></div>
							<div :class="$style.heroCap">{{ i18n.tsx.stpvYearReview.overviewOriginal({ count: nf.format(data.totals.originalNotes) }) }}</div>
						</div>
						<div :class="[$style.card, $style.heroCard]">
							<div :class="$style.heroNum">{{ nf.format(data.totals.receivedReactions + data.totals.sentReactions) }}</div>
							<div :class="$style.heroCap">{{ i18n.tsx.stpvYearReview.overviewReactions({ received: nf.format(data.totals.receivedReactions), sent: nf.format(data.totals.sentReactions) }) }}</div>
						</div>
					</div>
					<p :class="$style.hintLine">
						{{ i18n.tsx.stpvYearReview.overviewExtra({
							files: nf.format(data.totals.withFiles),
							polls: nf.format(data.totals.withPolls),
							cw: nf.format(data.totals.withCw),
							streak: data.totals.longestStreak,
							instances: data.totals.instances,
						}) }}
					</p>
				</section>

				<!-- 你的节奏 -->
				<section :class="$style.section">
					<div :class="$style.sectionHead">
						<span :class="$style.sectionTitle">{{ i18n.ts.stpvYearReview.heatmapTitle }}</span>
						<span :class="$style.sectionHint">{{ i18n.tsx.stpvYearReview.heatmapActiveDays({ count: activeDays }) }}</span>
					</div>
					<div :class="$style.card">
						<div :class="$style.heatWrap" :style="{ '--yr-cols': heatColumns.length }">
							<div :class="$style.months">
								<span v-for="m in monthLabels" :key="m.index" :style="{ gridColumn: `${m.index + 1} / span 3` }">{{ m.text }}</span>
							</div>
							<div :class="$style.heatGrid">
								<template v-for="(col, ci) in heatColumns" :key="ci">
									<div
										v-for="(day, di) in col"
										:key="`${ci}-${di}`"
										:class="[$style.cell, { [$style.cellEmpty]: day == null }]"
										:data-level="day ? level(day.count) : 0"
										:title="day ? `${day.date} · ${day.count}` : ''"
									></div>
								</template>
							</div>
							<div :class="$style.legend">
								<span>{{ i18n.ts.stpvYearReview.heatmapLess }}</span>
								<span v-for="l in [0, 1, 2, 3, 4]" :key="l" :class="$style.legendCell" :data-level="l"></span>
								<span>{{ i18n.ts.stpvYearReview.heatmapMore }}</span>
							</div>
						</div>
					</div>
				</section>

				<!-- 你什么时候在 -->
				<section :class="$style.section">
					<div :class="$style.sectionHead">
						<span :class="$style.sectionTitle">{{ i18n.ts.stpvYearReview.hoursTitle }}</span>
						<span :class="$style.sectionHint">{{ i18n.tsx.stpvYearReview.hoursPeakPeriod({ period: peakHourLabel }) }}</span>
					</div>
					<div :class="$style.card">
						<div :class="$style.hours">
							<div v-for="p in hourPeriods" :key="p.key" :class="$style.hourCol">
								<div :class="$style.hourTrack">
									<div
										:class="[$style.hourBar, { [$style.hourBarMax]: data.hours.peak === p.key }]"
										:style="{ height: (data.hours.counts[p.key] ?? 0) === 0 ? '0' : `${Math.max((data.hours.counts[p.key] ?? 0) / maxHour * 100, 2)}%` }"
									></div>
								</div>
								<div :class="$style.hourPercent">{{ hourPercent(p.key) }}%</div>
								<div :class="$style.hourLabel">{{ p.label() }}</div>
								<div :class="$style.hourRange">{{ p.range }}</div>
							</div>
						</div>
					</div>
				</section>

				<!-- 最热闹的 -->
				<section v-if="data.hot.mostRenoted || data.hot.mostReacted" :class="$style.section">
					<div :class="$style.sectionHead">
						<span :class="$style.sectionTitle">{{ i18n.ts.stpvYearReview.hotTitle }}</span>
					</div>

					<template v-if="hotSame">
						<div :class="$style.subhead">
							<i :class="$style.subheadDot"></i>
							{{ i18n.tsx.stpvYearReview.hotBoth({ renotes: hotRenoted!.count, reactions: hotReacted!.count }) }}
							<span :class="$style.subheadDate">{{ fmtDateTime(hotReacted!.note.createdAt) }}</span>
						</div>
						<div :class="[$style.card, $style.hotNote]">
							<SkNote :note="hotReacted!.note"/>
						</div>
					</template>
					<template v-else>
						<template v-if="hotRenoted">
							<div :class="$style.subhead">
								<i :class="$style.subheadDot"></i>
								{{ i18n.tsx.stpvYearReview.hotMostRenoted({ count: nf.format(hotRenoted.count), date: fmtDateTime(hotRenoted.note.createdAt) }) }}
							</div>
							<div :class="[$style.card, $style.hotNote]">
								<SkNote :note="hotRenoted.note"/>
							</div>
						</template>
						<template v-if="hotReacted">
							<div :class="$style.subhead">
								<i :class="$style.subheadDot"></i>
								{{ i18n.tsx.stpvYearReview.hotMostReacted({ count: nf.format(hotReacted.count), date: fmtDateTime(hotReacted.note.createdAt) }) }}
							</div>
							<div :class="[$style.card, $style.hotNote]">
								<SkNote :note="hotReacted.note"/>
							</div>
						</template>
					</template>
				</section>

				<!-- 你的口头禅 -->
				<section v-if="data.emojis.length > 0" :class="$style.section">
					<div :class="$style.sectionHead">
						<span :class="$style.sectionTitle">{{ i18n.ts.stpvYearReview.emojiTitle }}</span>
						<span :class="$style.sectionHint">{{ i18n.tsx.stpvYearReview.emojiCaption({ count: nf.format(data.totals.sentReactions) }) }}</span>
					</div>
					<div :class="$style.card">
						<div :class="$style.bars">
							<div v-for="e in data.emojis" :key="e.reaction" :class="$style.barRow">
								<div :class="$style.glyph">
									<MkCustomEmoji v-if="isCustomEmoji(e.reaction)" :name="e.reaction" :normal="true" :class="$style.glyphImg"/>
									<MkEmoji v-else :emoji="e.reaction" :class="$style.glyphImg"/>
								</div>
								<div :class="$style.track">
									<div :class="$style.fill" :style="{ width: `${e.count / maxEmoji * 100}%` }"></div>
								</div>
								<div :class="$style.barValue">{{ nf.format(e.count) }}</div>
							</div>
						</div>
					</div>
				</section>

				<!-- 今年和你一起的人 -->
				<section v-if="data.people.length > 0" :class="$style.section">
					<div :class="$style.sectionHead">
						<span :class="$style.sectionTitle">{{ i18n.ts.stpvYearReview.peopleTitle }}</span>
						<span :class="$style.sectionHint">{{ i18n.ts.stpvYearReview.peopleCaption }}</span>
					</div>
					<div :class="$style.people">
						<div v-for="p in data.people" :key="p.user.id" :class="[$style.card, $style.person]">
							<img v-if="p.user.avatarUrl" :class="[$style.personAvatar, '_yr-person']" :src="p.user.avatarUrl" alt="">
							<div v-else :class="[$style.personAvatar, $style.personAvatarFallback, '_yr-person']">{{ p.user.name.slice(0, 1).toUpperCase() }}</div>
							<div :class="[$style.personName, '_yr-person']">{{ p.user.name }}</div>
							<div :class="[$style.personAcct, '_yr-person']">@{{ p.user.username }}{{ p.user.host ? `@${p.user.host}` : '' }}</div>
							<div :class="$style.personRel">{{ p.isNew ? i18n.tsx.stpvYearReview.peopleNew({ count: p.replies }) : i18n.tsx.stpvYearReview.peopleMutual({ count: p.replies }) }}</div>
						</div>
					</div>
				</section>

				<!-- 带走一份 -->
				<section :class="$style.section">
					<div :class="$style.sectionHead">
						<span :class="$style.sectionTitle">{{ i18n.ts.stpvYearReview.shareTitle }}</span>
						<span :class="$style.sectionHint">{{ i18n.ts.stpvYearReview.shareCaption }}</span>
					</div>
					<div :class="[$style.card, $style.share]">
						<div :class="$style.shareCard">
							<div>
								<div :class="$style.shareSmall">Stelpolva</div>
								<div :class="[$style.shareSmall, $style.shareSmallAccent]">{{ i18n.tsx.stpvYearReview.titleWithYear({ year: data.year }) }}</div>
							</div>
							<div :class="$style.shareMid">
								<div>
									<div :class="$style.shareBig">{{ nf.format(data.totals.notes) }}</div>
									<div :class="$style.shareSub">{{ charsDisplay.short }}</div>
								</div>
								<div :class="$style.shareKv"><span>{{ i18n.ts.stpvYearReview.shareNightRate }}</span><b>{{ nightPercentOf(data) }}%</b></div>
								<div :class="$style.shareKv"><span>{{ i18n.ts.stpvYearReview.shareStreak }}</span><b>{{ data.totals.longestStreak }}</b></div>
								<div :class="$style.shareKv"><span>{{ i18n.ts.stpvYearReview.shareReceivedReactions }}</span><b>{{ nf.format(data.totals.receivedReactions) }}</b></div>
							</div>
							<div>
								<div :class="$style.shareFoot">@{{ myUsername }} · {{ data.year }}</div>
							</div>
						</div>
						<div :class="$style.shareExplain">
							<div :class="$style.actions">
								<MkButton primary @click="saveImage"><i class="ph-download-simple ph-bold ph-lg"></i>{{ i18n.ts.stpvYearReview.shareSave }}</MkButton>
								<MkButton @click="copyText"><i class="ph-copy ph-bold ph-lg"></i>{{ i18n.ts.stpvYearReview.shareCopy }}</MkButton>
							</div>
							<p :class="$style.hintLine">{{ i18n.ts.stpvYearReview.shareCopyNote }}</p>
						</div>
					</div>
				</section>
			</template>
		</div>
	</div>
</MkStickyContainer>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import MkButton from '@/components/MkButton.vue';
import { copyToClipboard } from '@/utility/copy-to-clipboard';
import { numberFormat, versatileLang } from '@/utility/intl-const';
import { misskeyApi } from '@/utility/misskey-api';
import { definePage } from '@/page';
import { $i } from '@/i';
import SkNote from '@/components/SkNote.vue';
import * as Misskey from 'misskey-js';

type YearReviewResponse = Misskey.entities.StpvYearReviewShowResponse;
type YearReviewData = NonNullable<YearReviewResponse['data']>;
type HourPeriod = YearReviewData['hours']['peak'];

const nf = numberFormat;

function currentTzOffset(): number {
	return -new Date().getTimezoneOffset() / 60;
}

const loading = ref(true);
const starting = ref(false);
const state = ref<'none' | 'done' | 'pending' | 'error' | 'closed'>('done');
const data = ref<YearReviewData | null>(null);
const queued = ref(0);
const privacy = ref(false);

const myUsername = computed(() => $i?.username ?? '');

// ---------------------------------------------------------------------------
// 状态
// ---------------------------------------------------------------------------

const targetYear = computed(() => {
	const now = new Date();
	return now.getMonth() + 1 === 12 ? now.getFullYear() : now.getFullYear() - 1;
});

function apply(res: YearReviewResponse) {
	if (res.state === 'done') data.value = res.data;
	if (res.state === 'pending') queued.value = res.queued;
	state.value = res.state;
	loading.value = false;
}

async function load() {
	loading.value = true;

	// 这个活动只在 12 月 / 1 月存在（见设计），其余月份直接显示「已结束」，连接口都不问
	const month = new Date().getMonth() + 1;
	if (month !== 12 && month !== 1) {
		state.value = 'closed';
		loading.value = false;
		return;
	}

	try {
		// show：算过就 200（done / pending），没算过就 404。
		// 注意：这里**故意不自动 generate**。生成会占掉 48 小时的窗口，
		// 必须由用户显式点（设置页按钮，或页面上的「现在生成」），否则用户永远看不到那个弹窗。
		apply(await misskeyApi('stpv/year-review/show', { tzOffset: currentTzOffset() }));
	} catch (err: any) {
		if (err?.code === 'NO_YEAR_REVIEW') {
			state.value = 'none';
			loading.value = false;
			return;
		}

		console.error(err);
		state.value = 'error';
		loading.value = false;
	}
}

/** 页面上的「现在生成」：弹窗 + 重新加载 */
async function startGenerate() {
	starting.value = true;
	try {
		await misskeyApi('stpv/year-review/generate', { tzOffset: currentTzOffset() });
		await os.alert({
			type: 'info',
			title: i18n.tsx.stpvYearReview.startTitle({ year: targetYear.value }),
			text: i18n.tsx.stpvYearReview.startBody({
				from: `${targetYear.value}-01-01`,
				to: `${targetYear.value}-12-31`,
				tz: `UTC${currentTzOffset() >= 0 ? '+' : '-'}${Math.abs(currentTzOffset())}`,
			}),
		});
	} catch (err) {
		console.error(err);
		await os.alert({
			type: 'error',
			title: i18n.ts.stpvYearReview.failedTitle,
			text: i18n.ts.stpvYearReview.failedBody,
		});
	} finally {
		starting.value = false;
	}

	await load();
}

onMounted(() => {
	void load();
});

// ---------------------------------------------------------------------------
// 时间 / 格式化
// ---------------------------------------------------------------------------

function pad(n: number): string {
	return `${n}`.padStart(2, '0');
}

function fmtDateTime(input: string | Date): string {
	const d = typeof input === 'string' ? new Date(input) : input;
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const tzText = computed(() => {
	const offset = data.value?.period.tzOffset ?? currentTzOffset();
	return offset >= 0
		? i18n.tsx.stpvYearReview.tzEast({ offset })
		: i18n.tsx.stpvYearReview.tzWest({ offset: -offset });
});

const charsDisplay = computed(() => {
	const chars = data.value?.totals.chars ?? 0;
	const isZh = versatileLang.startsWith('zh');
	if (isZh) {
		return {
			value: (chars / 10000).toFixed(1),
			unit: i18n.ts.stpvYearReview.overviewCharsUnitWan,
			short: `${(chars / 10000).toFixed(1)} ${i18n.ts.stpvYearReview.overviewCharsUnitWan}`,
		};
	}
	return {
		value: nf.format(chars),
		unit: i18n.ts.stpvYearReview.overviewCharsUnit,
		short: `${nf.format(chars)} ${i18n.ts.stpvYearReview.overviewCharsUnit}`,
	};
});

/** 「活动已结束」页要显示的上一次年份 / 下一次开放时间 */
const closedYear = computed(() => new Date().getFullYear() - 1);

const nextOpenYear = computed(() => {
	const now = new Date();
	const y = now.getFullYear();
	return now.getMonth() + 1 >= 2 ? y : y + 1;
});

const nextOpen = computed(() => `${nextOpenYear.value}-12-01`);

// ---------------------------------------------------------------------------
// 热图
// ---------------------------------------------------------------------------

type HeatDay = { date: string; count: number };

const heatColumns = computed<((HeatDay | null)[])[]>(() => {
	const days = data.value?.activity.days ?? [];
	if (days.length === 0) return [];

	const cols: (HeatDay | null)[][] = [];
	let col: (HeatDay | null)[] = new Array(7).fill(null);
	let idx = new Date(`${days[0].date}T00:00:00`).getDay();

	for (const d of days) {
		col[idx] = d;
		idx++;
		if (idx === 7) {
			cols.push(col);
			col = new Array(7).fill(null);
			idx = 0;
		}
	}
	if (idx > 0) cols.push(col);

	return cols;
});

const monthLabels = computed(() => {
	const labels: { index: number; text: string }[] = [];
	const fmt = new Intl.DateTimeFormat(versatileLang, { month: 'short' });
	let last = -1;

	heatColumns.value.forEach((col, i) => {
		const first = col.find(d => d != null);
		if (!first) return;
		const date = new Date(`${first.date}T00:00:00`);
		const month = date.getMonth();
		if (month !== last) {
			last = month;
			labels.push({ index: i, text: fmt.format(date) });
		}
	});

	return labels;
});

const activeDays = computed(() => data.value?.activity.days.filter(d => d.count > 0).length ?? 0);

function level(count: number): number {
	if (count === 0) return 0;
	if (count <= 2) return 1;
	if (count <= 4) return 2;
	if (count <= 7) return 3;
	return 4;
}

// ---------------------------------------------------------------------------
// 时段 / emoji / 热门帖
// ---------------------------------------------------------------------------

const hourPeriods = [
	{ key: 'morning' as const, label: () => i18n.ts.stpvYearReview.hoursMorning, range: '05–11' },
	{ key: 'afternoon' as const, label: () => i18n.ts.stpvYearReview.hoursAfternoon, range: '11–17' },
	{ key: 'evening' as const, label: () => i18n.ts.stpvYearReview.hoursEvening, range: '17–23' },
	{ key: 'night' as const, label: () => i18n.ts.stpvYearReview.hoursLateNight, range: '23–05' },
];

const maxHour = computed(() => Math.max(...hourPeriods.map(p => data.value?.hours.counts[p.key] ?? 0), 1));

function hourPercent(key: HourPeriod): number {
	const total = data.value?.hours.total ?? 0;
	if (total <= 0) return 0;
	return Math.round((data.value?.hours.counts[key] ?? 0) / total * 100);
}

function nightPercentOf(d: YearReviewData): number {
	if (d.hours.total <= 0) return 0;
	return Math.round((d.hours.counts.night ?? 0) / d.hours.total * 100);
}

const peakHourLabel = computed(() => {
	const peak = data.value?.hours.peak;
	return hourPeriods.find(p => p.key === peak)?.label() ?? '';
});

const maxEmoji = computed(() => Math.max(...(data.value?.emojis.map(e => e.count) ?? [1])));

const hotRenoted = computed(() => data.value?.hot.mostRenoted ?? null);

const hotReacted = computed(() => data.value?.hot.mostReacted ?? null);

const hotSame = computed(() => {
	if (!hotRenoted.value || !hotReacted.value) return false;
	return hotRenoted.value.note.id === hotReacted.value.note.id;
});

function isCustomEmoji(reaction: string): boolean {
	return /^[a-zA-Z0-9_+-]+$/.test(reaction);
}

// ---------------------------------------------------------------------------
// 分享
// ---------------------------------------------------------------------------

async function copyText() {
	const d = data.value;
	if (!d) return;

	// 文案在前端拼，后端只给数据（否则英文用户会拿到中文文案）
	const lines = [
		i18n.tsx.stpvYearReview.titleWithYear({ year: d.year }),
		'',
		`${nf.format(d.totals.notes)} ${i18n.ts.stpvYearReview.overviewNotes} · ${charsDisplay.value.short}`,
		`${i18n.ts.stpvYearReview.shareNightRate} ${nightPercentOf(d)}%`,
		`${i18n.ts.stpvYearReview.shareStreak} ${d.totals.longestStreak}`,
		`${i18n.ts.stpvYearReview.shareReceivedReactions} ${nf.format(d.totals.receivedReactions)}`,
	];

	await copyToClipboard(lines.join('\n'));
}

async function saveImage() {
	try {
		const d = data.value;
		if (!d) return;

		const canvas = document.createElement('canvas');
		canvas.width = 1080;
		canvas.height = 1920;
		const ctx = canvas.getContext('2d');
		if (ctx == null) throw new Error('no 2d context');

		const accent = getComputedStyle(document.documentElement).getPropertyValue('--MI_THEME-accent').trim() || '#b4e900';
		const panel = getComputedStyle(document.documentElement).getPropertyValue('--MI_THEME-panel').trim() || '#192320';
		const bg = getComputedStyle(document.documentElement).getPropertyValue('--MI_THEME-bg').trim() || '#0C1210';

		const grad = ctx.createLinearGradient(0, 0, 0, 1920);
		grad.addColorStop(0, panel);
		grad.addColorStop(1, bg);
		ctx.fillStyle = grad;
		ctx.fillRect(0, 0, 1080, 1920);

		ctx.fillStyle = accent;
		ctx.font = 'bold 34px system-ui, sans-serif';
		ctx.fillText(`STELPOLVA  ${d.year} 年度总结`, 80, 160);

		ctx.fillStyle = '#ffffff';
		ctx.font = 'bold 190px system-ui, sans-serif';
		ctx.fillText(nf.format(d.totals.notes), 72, 420);

		ctx.fillStyle = 'rgba(255,255,255,0.7)';
		ctx.font = '40px system-ui, sans-serif';
		ctx.fillText(charsDisplay.value.short, 80, 500);

		let y = 700;
		const rows: [string, string][] = [
			[i18n.ts.stpvYearReview.shareNightRate, `${nightPercentOf(d)}%`],
			[i18n.ts.stpvYearReview.shareStreak, `${d.totals.longestStreak}`],
			[i18n.ts.stpvYearReview.shareReceivedReactions, nf.format(d.totals.receivedReactions)],
		];
		for (const [label, value] of rows) {
			ctx.fillStyle = 'rgba(255,255,255,0.55)';
			ctx.font = '38px system-ui, sans-serif';
			ctx.fillText(label, 80, y);
			if (value) {
				ctx.fillStyle = '#ffffff';
				ctx.textAlign = 'right';
				ctx.fillText(value, 1000, y);
				ctx.textAlign = 'left';
			}
			y += 76;
		}

		ctx.fillStyle = 'rgba(255,255,255,0.45)';
		ctx.font = '34px system-ui, sans-serif';
		ctx.fillText(`@${myUsername.value} · ${d.year}`, 80, 1700);

		const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
		if (blob == null) throw new Error('toBlob failed');

		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `stelpolva-${d.year}-year-review.png`;
		a.click();
		URL.revokeObjectURL(a.href);
	} catch (err) {
		console.error(err);
		os.alert({ type: 'error', text: i18n.ts.stpvYearReview.shareSaveFailed });
	}
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

const headerActions = computed(() => [{
	icon: privacy.value ? 'ph-eye-slash ph-bold ph-lg' : 'ph-eye ph-bold ph-lg',
	text: i18n.ts.stpvYearReview.privacy,
	handler: () => { privacy.value = !privacy.value; },
}]);

definePage(() => ({
	title: data.value && !loading.value
		? i18n.tsx.stpvYearReview.titleWithYear({ year: data.value.year })
		: i18n.ts.stpvYearReview.title,
	icon: 'ph-sparkle ph-bold ph-lg',
}));
</script>

<style lang="scss" module>
.root {
	--yr-panel: var(--MI_THEME-panel);
	--yr-accent: var(--MI_THEME-accent);
	--yr-muted: color-mix(in srgb, var(--MI_THEME-fg) 60%, transparent);
	--yr-faint: color-mix(in srgb, var(--MI_THEME-fg) 38%, transparent);
	--yr-radius: 12px;

	display: flex;
	flex-direction: column;
	gap: 26px;
}

.card {
	background: var(--yr-panel);
	border-radius: var(--yr-radius);
	padding: 18px;
	box-sizing: border-box;
}

// SkNote 的 .article 自己就有 padding: 28px 32px，外层卡片再叠 18px 就翻倍了。
.hotNote {
	padding: 0;
	overflow: hidden;
}

// SkNote 自带的底部工具栏（回复/转发/引用/收藏/表情/菜单）在年度总结里没用：
// 这里只是回顾，不鼓励原地互动。SkNote 没有 hideActions 之类的开关，所以用 CSS 藏掉。
// 需要 !important：SkNote 里这条是 `.root .footer { display: flex }`（两个类），
// 比这里的 `.hotNote footer`（一个类 + 一个标签）优先级高，不加覆盖不了。
// footer 全站只有 SkNote 渲染（引用用的 SkNoteSimple 没有）。
.hotNote :global(footer) {
	display: none !important;
}

.center {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 10px;
	padding: 56px 20px;
	text-align: center;
}

.loadingWrap {
	display: flex;
	justify-content: center;
	padding: 80px 0;
}

.spinner {
	width: 44px;
	height: 44px;
	border-radius: 50%;
	border: 3px solid color-mix(in srgb, var(--MI_THEME-fg) 12%, transparent);
	border-top-color: var(--yr-accent);
	animation: yr-spin 1s linear infinite;
	margin-bottom: 6px;
}

@keyframes yr-spin {
	to { transform: rotate(360deg); }
}

.headline {
	font-size: 15px;
	font-weight: 700;
}

.muted {
	font-size: 12.5px;
	color: var(--yr-muted);
	max-width: 480px;
}

.preWrap {
	white-space: pre-wrap;
}

.iconBig {
	color: var(--yr-muted);
}

/* ---------- 隐私 ---------- */

.privacy :global(._yr-person) {
	filter: blur(5px) saturate(0.6);
	pointer-events: none;
	user-select: none;
}

.privacyBanner {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 10px 14px;
	border-radius: 10px;
	background: color-mix(in srgb, var(--MI_THEME-link) 12%, transparent);
	border: 1px solid color-mix(in srgb, var(--MI_THEME-link) 30%, transparent);
	color: var(--MI_THEME-link);
	font-size: 12px;
}

/* ---------- 统计范围 ---------- */

.periodBar {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 10px;
	padding: 12px 16px;
	border-radius: var(--yr-radius);
	background: color-mix(in srgb, var(--yr-accent) 14%, transparent);
	border: 1px solid color-mix(in srgb, var(--yr-accent) 22%, transparent);
	font-size: 12.5px;
	color: var(--yr-muted);

	b {
		color: var(--MI_THEME-fg);
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}
}

.periodLabel {
	color: var(--yr-muted);
}

.periodMeta {
	color: var(--yr-faint);
}

/* ---------- 段落 ---------- */

.section {
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.sectionHead {
	display: flex;
	align-items: baseline;
	gap: 10px;
	padding: 0 2px;
}

.sectionTitle {
	font-size: 13px;
	font-weight: 700;
	color: var(--yr-muted);
	letter-spacing: 0.04em;
}

.sectionHint {
	font-size: 11.5px;
	color: var(--yr-faint);
}

.hintLine {
	margin: 0;
	padding: 0 2px;
	font-size: 11.5px;
	color: var(--yr-faint);
	line-height: 1.6;
}

/* ---------- 概览 ---------- */

.hero {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 12px;
}

.heroCard {
	text-align: center;
	padding: 20px 12px;
}

.heroAccent .heroNum {
	color: var(--yr-accent);
}

.heroNum {
	font-size: 30px;
	font-weight: 800;
	letter-spacing: -0.01em;
	font-variant-numeric: tabular-nums;
}

.heroUnit {
	font-size: 15px;
	font-weight: 700;
	color: var(--yr-muted);
	margin-left: 2px;
}

.heroCap {
	font-size: 12px;
	color: var(--yr-faint);
	margin-top: 4px;
}

/* ---------- 热图 ---------- */

.heatWrap {
	padding-bottom: 4px;
}

.months {
	display: grid;
	grid-template-columns: repeat(var(--yr-cols, 53), minmax(0, 1fr));
	gap: 3px;
	height: 15px;
	margin-bottom: 4px;
	font-size: 10px;
	color: var(--yr-faint);

	span {
		white-space: nowrap;
		overflow: visible;
	}
}

.heatGrid {
	display: grid;
	grid-auto-flow: column;
	grid-template-rows: repeat(7, minmax(0, 1fr));
	grid-template-columns: repeat(var(--yr-cols, 53), minmax(0, 1fr));
	gap: 3px;
	width: 100%;
}

.cell {
	aspect-ratio: 1;
	width: 100%;
	border-radius: 2px;
	background: var(--yr-accent);
	opacity: 0;
}

.cellEmpty {
	background: color-mix(in srgb, var(--MI_THEME-fg) 7%, transparent);
	opacity: 1;
}

.cell[data-level="1"] { opacity: 0.22; }
.cell[data-level="2"] { opacity: 0.42; }
.cell[data-level="3"] { opacity: 0.68; }
.cell[data-level="4"] { opacity: 1; }

.legend {
	display: flex;
	align-items: center;
	gap: 5px;
	margin-top: 10px;
	font-size: 11px;
	color: var(--yr-faint);
}

.legendCell {
	display: inline-block;
	width: 12px;
	height: 12px;
	border-radius: 2px;
	background: var(--yr-accent);
	opacity: 0;
}

.legendCell[data-level="0"] {
	background: color-mix(in srgb, var(--MI_THEME-fg) 7%, transparent);
	opacity: 1;
}

.legendCell[data-level="1"] { opacity: 0.22; }
.legendCell[data-level="2"] { opacity: 0.42; }
.legendCell[data-level="3"] { opacity: 0.68; }
.legendCell[data-level="4"] { opacity: 1; }

/* ---------- 时段 ---------- */

.hours {
	display: flex;
	align-items: flex-end;
	gap: 10px;
}

.hourCol {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 4px;
}

.hourTrack {
	width: 100%;
	height: 92px;
	display: flex;
	align-items: flex-end;
}

.hourBar {
	width: 100%;
	border-radius: 4px 4px 0 0;
	background: var(--yr-accent);
	opacity: 0.32;
	transition: height 0.3s ease;
}

.hourBarMax {
	opacity: 1;
}

.hourPercent {
	font-size: 12px;
	font-weight: 700;
	font-variant-numeric: tabular-nums;
	color: var(--yr-fg);
}

.hourLabel {
	font-size: 11.5px;
	color: var(--yr-fg);
}

.hourRange {
	font-size: 10px;
	font-variant-numeric: tabular-nums;
	color: var(--yr-faint);
}

/* ---------- 最热闹的 ---------- */

.subhead {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 0 2px;
	font-size: 12px;
	color: var(--yr-muted);
	font-variant-numeric: tabular-nums;
}

.subheadDot {
	width: 6px;
	height: 6px;
	border-radius: 50%;
	background: var(--yr-accent);
	flex: 0 0 auto;
}

.subheadDate {
	color: var(--yr-faint);
}

/* ---------- 口头禅 ---------- */

.bars {
	display: grid;
	gap: 10px;
}

.barRow {
	display: grid;
	grid-template-columns: 62px 1fr 58px;
	align-items: center;
	gap: 12px;
}

.glyph {
	display: flex;
	justify-content: center;
	align-items: center;
	min-height: 22px;
}

.glyphImg {
	height: 20px !important;
	width: auto;
}

.track {
	height: 8px;
	border-radius: 999px;
	background: color-mix(in srgb, var(--MI_THEME-fg) 8%, transparent);
	overflow: hidden;
}

.fill {
	height: 100%;
	border-radius: 999px;
	background: var(--yr-accent);
}

.barValue {
	text-align: right;
	font-size: 12px;
	color: var(--yr-muted);
	font-variant-numeric: tabular-nums;
}

/* ---------- 一起的人 ---------- */

.people {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 12px;
}

.person {
	text-align: center;
	padding: 16px 14px;
}

.personAvatar {
	width: 56px;
	height: 56px;
	border-radius: 50%;
	margin: 0 auto 10px;
	display: block;
	object-fit: cover;
}

.personAvatarFallback {
	display: grid;
	place-items: center;
	background: linear-gradient(135deg, #2b4a3f, #6f8f3a);
	color: #dee7e4;
	font-weight: 700;
	font-size: 20px;
}

.personName {
	font-weight: 700;
	font-size: 13.5px;
}

.personAcct {
	font-size: 11.5px;
	color: var(--yr-faint);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.personRel {
	margin-top: 8px;
	font-size: 11.5px;
	color: var(--yr-accent);
}

/* ---------- 带走一份 ---------- */

.share {
	display: flex;
	gap: 20px;
	align-items: flex-start;
	flex-wrap: wrap;
}

.shareCard {
	width: 240px;
	aspect-ratio: 9 / 16;
	border-radius: 14px;
	padding: 22px 18px 26px;
	box-sizing: border-box;
	background: linear-gradient(160deg, var(--yr-panel) 0%, var(--MI_THEME-bg) 100%);
	border: 1px solid color-mix(in srgb, var(--MI_THEME-fg) 10%, transparent);
	display: flex;
	flex-direction: column;
	justify-content: space-between;
	flex: 0 0 auto;
}

.shareSmall {
	font-size: 10.5px;
	letter-spacing: 0.14em;
	color: var(--yr-faint);
	text-transform: uppercase;
}

.shareSmallAccent {
	letter-spacing: 0.06em;
	color: var(--yr-accent);
}

.shareMid {
	display: grid;
	gap: 10px;
}

.shareBig {
	font-size: 40px;
	font-weight: 800;
	line-height: 1;
	font-variant-numeric: tabular-nums;
}

.shareSub {
	font-size: 11.5px;
	color: var(--yr-muted);
	margin-top: 6px;
}

.shareKv {
	display: flex;
	justify-content: space-between;
	font-size: 12px;
	color: var(--yr-muted);

	b {
		color: var(--MI_THEME-fg);
		font-variant-numeric: tabular-nums;
	}
}

.shareFoot {
	font-size: 11px;
	color: var(--yr-faint);
	margin-top: 8px;
}

.shareExplain {
	flex: 1;
	min-width: 220px;
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.actions {
	display: flex;
	flex-wrap: wrap;
	gap: 10px;
}

/* ---------- 响应式 ---------- */

@container (max-width: 600px) {
	.hero {
		grid-template-columns: 1fr;
	}

	.people {
		grid-template-columns: 1fr;
	}
}
</style>
