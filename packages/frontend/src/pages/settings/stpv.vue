<!--
SPDX-FileCopyrightText: Linca
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps_m">
	<MkInfo>
		{{ i18n.ts._stpvPlus.info }}
	</MkInfo>

	<FormSection first>
		<template #label>{{ i18n.ts.appearance }}</template>

		<div class="_gaps_m">
			<div class="_gaps_s">
				<SearchMarker :keywords="['appear']">
					<MkSelect v-model="defaultFont.fontFace">
						<template #label>
							<SearchLabel>
								{{ i18n.ts._stpvPlus.defaultFont.label }}
							</SearchLabel>
						</template>
						<template #caption>
							{{ i18n.ts._stpvPlus.defaultFont.caption }}
						</template>
						<option
							v-for="item in defaultFont.fontList"
							:key="item.id"
							:value="item.id"
						>
							{{ item.name }}
						</option>
					</MkSelect>
					<template v-if="defaultFont.fontFace === 'custom'">
						<template v-if="!canQueryLocalFonts()">
							<MkInfo warn>
								{{ i18n.ts.stpvWarnNoQueryLocalFonts }}
							</MkInfo>
							<MkInput v-model="customFontface">
								<template #label>{{ i18n.ts._stpvPlus.customFont.label }}</template>
								<template #caption>
									{{ i18n.ts._stpvPlus.customFont.caption }}
								</template>
							</MkInput>
						</template>
						<MkLoading v-else-if="isAskingLocalFonts()"/>
						<select v-else v-model="customFontface" :class="$style.customFontSelect">
							<option
								v-for="item in localFontsList"
								:key="item.family"
								:style="{ 'font-family': item.family }"
								:value="item.family"
							>
								{{ item.fullName }}
							</option>
						</select>
					</template>
					<MkRadios v-if="defaultFont.availableTypes.length > 0" v-model="defaultFont.fontFaceType">
						<template #label>{{ i18n.ts._stpvPlus.fontType.label }}</template>
						<template #caption>
							{{ i18n.ts._stpvPlus.fontType.caption }}
						</template>
						<option
							v-for="item in defaultFont.availableTypes"
							:key="item.id"
							:value="item.id"
						>
							{{ item.name }}
						</option>
					</MkRadios>
				</SearchMarker>
			</div>
			<div class="_gaps_s">
				<MkSwitch v-model="stpvDisableAllReactions">
					{{ i18n.ts._stpvPlus.disableAllReactions.label }}
					<template #caption>{{ i18n.ts._stpvPlus.disableAllReactions.caption }}</template>
				</MkSwitch>
			</div>
			<div v-show="collapsedInReplyTo" class="_gaps_s">
				<MkSwitch v-model="stpvHideReplyAcct">
					{{ i18n.ts._stpvPlus.hideReplyAcct.label }}
					<template #caption>{{ i18n.ts._stpvPlus.hideReplyAcct.caption }}</template>
				</MkSwitch>
			</div>
		</div>
	</FormSection>

	<FormSection>
		<template #label>{{ i18n.ts.emojiPicker }}</template>
		<div class="_gaps_m">
			<div class="_gaps_s">
				<MkRange v-model="stpvEmojiPickerItemSize" :min="1" :max="3" :step="0.25">
					<template #label>{{ i18n.ts.stpvEmojiPickerItemSize }}</template>
					<template #caption>
						<MkFolder :spacerMin="0" :spacerMax="0">
							<template #label>{{ i18n.ts.preview }}</template>
							<MkEmojiPicker :class="$style.emojiPickerPreview"></MkEmojiPicker>
						</MkFolder>
					</template>
				</MkRange>
			</div>
		</div>
	</FormSection>

	<FormSection>
		<template #label>{{ i18n.ts._stpvPlus.disableTimeline.label }}</template>
		<div class="_gaps_m">
			<div class="_gaps_s">
				<template v-for="name in TimelineSwipeKeys" :key="name">
					<MkSwitch v-model="timelineSwipeDisabled[name]">
						{{ i18n.tsx._stpvPlus.disableTimeline.caption({ name: getTranslatedTimelineName(name) }) }}
					</MkSwitch>
				</template>
			</div>
		</div>
	</FormSection>

	<FormSection>
		<template #label>{{ i18n.ts.behavior }}</template>
		<div class="_gaps_m">
			<div class="_gaps_s">
				<MkSwitch v-model="stpvAdvancedPostForm">
					{{ i18n.ts._stpvPlus.advancedPostForm.label }}
					<template #caption>{{ i18n.ts._stpvPlus.advancedPostForm.caption }}</template>
				</MkSwitch>
			</div>
			<div v-if="isAprilFoolsDay" class="_gaps_s">
				<MkSwitch v-model="stpvAprilFools">
					{{ i18n.ts._stpvPlus.aprilFools.label }}
					<template #caption>{{ i18n.ts._stpvPlus.aprilFools.caption }}</template>
				</MkSwitch>
			</div>
			<div class="_gaps_s">
				<MkSwitch v-model="stpvCombineRepliesQuotes">
					{{ i18n.ts._stpvPlus.combineRepliesQuotes.label }}
					<template #caption>{{ i18n.ts._stpvPlus.combineRepliesQuotes.caption }}</template>
				</MkSwitch>
			</div>
			<div class="_gaps_s">
				<MkRadios v-model="autoSpacingBehaviour">
					<template #label>自动空格</template>
					<option :value="null">{{ i18n.ts.disabled }}</option>
					<option value="all">{{ i18n.ts.all }}</option>
					<option value="special">智能</option>
					<template #caption>在帖子正文的中文与英文之间自动加入缺失的空格。当选择“智能”时，一部分通常认为是混合词的（B超，X光等）会被保留</template>
				</MkRadios>
			</div>
		</div>
	</FormSection>

	<FormSection>
		<template #label>{{ i18n.ts.muteAndBlock }}</template>
		<div class="_gaps_m">
			<div class="_gaps_s">
				<MkTextarea v-model="stpvMutedUsersList" manualSave>
					<template #label>{{ i18n.ts._stpvPlus.softMutedUsers.label }}</template>
					<template #caption>{{ i18n.ts._stpvPlus.softMutedUsers.caption }}</template>
				</MkTextarea>
			</div>
			<div class="_gaps_s">
				<MkTextarea v-model="stpvMutedNotesList" manualSave>
					<template #label>{{ i18n.ts._stpvPlus.softMutedNotes.label }}</template>
					<template #caption>{{ i18n.ts._stpvPlus.softMutedNotes.caption }}</template>
				</MkTextarea>
			</div>
			<div class="_gaps_s">
				<MkTextarea v-model="stpvMutedDomainsList" manualSave>
					<template #label>{{ i18n.ts._stpvPlus.softMutedDomains.label }}</template>
					<template #caption>{{ i18n.ts._stpvPlus.softMutedDomains.caption }}</template>
				</MkTextarea>
			</div>
		</div>
	</FormSection>

	<FormSection>
		<template #label>{{ i18n.ts.operations }}</template>
		<div class="_gaps_m">
			<div class="_gaps_s">
				<MkButton link to="/make-private-many"><i class="ph-eye-slash ph-bold ph-lg"></i> {{ i18n.ts.makePrivate.bulkText }}</MkButton>
			</div>
			<div class="_gaps_s">
				<MkButton link :to="`/stpv/reactions-stat`"><i class="ph-chart-bar ph-bold ph-lg"></i> {{ i18n.ts.stpvReactionsStat }} </MkButton>
			</div>
			<div v-if="yearReviewAvailable" class="_gaps_s">
				<MkButton primary @click="openYearReview"><i class="ph-sparkle ph-bold ph-lg"></i> {{ i18n.tsx.stpvYearReview.open({ year: yearReviewYear }) }} </MkButton>
			</div>
		</div>
	</FormSection>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { useRouter } from '@/router.js';
import MkSwitch from '@/components/MkSwitch.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkButton from '@/components/MkButton.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkSelect from '@/components/MkSelect.vue';
import { i18n } from '@/i18n.js';
import FormSection from '@/components/form/section.vue';
import MkInfo from '@/components/MkInfo.vue';
import { getDefaultFontSettings } from '@/utility/font-settings';
import MkTextarea from '@/components/MkTextarea.vue';
import { TimelineSwipeKeys } from '@/stpv-store-ext';
import { isBasicTimeline } from '@/timelines';
import { miLocalStorage } from '@/local-storage';
import MkInput from '@/components/MkInput.vue';
import MkEmojiPicker from '@/components/MkEmojiPicker.vue';
import MkRange from '@/components/MkRange.vue';
import { instance } from '@/instance';
import { store } from '@/store';
import { definePage } from '@/page';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api';

// 年度总结：只在 12 月 / 1 月出现
const router = useRouter();

const yearReviewYear = computed(() => {
	const now = new Date();
	return now.getMonth() + 1 === 12 ? now.getFullYear() : now.getFullYear() - 1;
});

const yearReviewAvailable = computed(() => {
	const month = new Date().getMonth() + 1;
	return month === 12 || month === 1;
});

async function openYearReview() {
	const year = yearReviewYear.value;
	const tzOffset = -new Date().getTimezoneOffset() / 60;

	try {
		// 先 show：算过就直接进页面（含「还在算」），没算过才触发生成
		await misskeyApi('stpv/year-review/show', { tzOffset });
	} catch (err: any) {
		if (err?.code !== 'NO_YEAR_REVIEW') {
			console.error(err);
			await os.alert({
				type: 'error',
				title: i18n.ts.stpvYearReview.failedTitle,
				text: i18n.ts.stpvYearReview.failedBody,
			});
			return;
		}

		// 没有生成过 → 触发生成
		try {
			await misskeyApi('stpv/year-review/generate', { tzOffset });
		} catch (genErr) {
			console.error(genErr);
			await os.alert({
				type: 'error',
				title: i18n.ts.stpvYearReview.failedTitle,
				text: i18n.ts.stpvYearReview.failedBody,
			});
			return;
		}

		await os.alert({
			type: 'info',
			title: i18n.tsx.stpvYearReview.startTitle({ year }),
			text: i18n.tsx.stpvYearReview.startBody({
				from: `${year}-01-01`,
				to: `${year}-12-31`,
				tz: `UTC${tzOffset >= 0 ? '+' : '-'}${Math.abs(tzOffset)}`,
			}),
		});
	}

	await router.push('/stpv/year-review');
}

const defaultFont = getDefaultFontSettings();
console.log(defaultFont);
const collapsedInReplyTo = store.r.collapseNotesRepliedTo;

const today = ref(new Date());
const isAprilFoolsDay = computed(() =>
	instance.stpvAprilFoolsEnabled &&
	// .getMonth() is a zero-based value
	today.value.getMonth() === 3 &&
	// ...but .getDate() is a one-based value
	today.value.getDate() === 1,
);

const autoSpacingBehaviour = computed(store.makeGetterSetter('chineseAutospacing'));
const stpvDisableAllReactions = computed(store.makeGetterSetter('stpvDisableAllReactions'));
const stpvHideReplyAcct = computed(store.makeGetterSetter('stpvHideReplyAcct'));
const stpvAdvancedPostForm = computed(store.makeGetterSetter('stpvAdvancedPostForm'));
const stpvCombineRepliesQuotes = computed(store.makeGetterSetter('stpvCombineRepliesQuotes'));
const stpvEmojiPickerItemSize = computed(store.makeGetterSetter('stpvEmojiPickerItemSize'));
const stpvAprilFools = computed(store.makeGetterSetter('stpvAprilFools'));

const stpvMutedUsersList = computed({
	get: () => store.r.stpvClientMutedUsers.value.filter(x => x).join('\n'),
	set: (v) => {
		store.set('stpvClientMutedUsers', v.split('\n').filter(x => x.trim()).slice(0, 100));
	},
});
const stpvMutedNotesList = computed({
	get: () => store.r.stpvClientMutedNotes.value.filter(x => x).join('\n'),
	set: (v) => {
		store.set('stpvClientMutedNotes', v.split('\n').filter(x => x.trim()).slice(0, 100));
	},
});
const stpvMutedDomainsList = computed({
	get: () => store.r.stpvClientMutedDomains.value.filter(x => x).join('\n'),
	set: (v) => {
		store.set('stpvClientMutedNotes', v.split('\n').filter(x => x.trim()).slice(0, 100));
	},
});
const timelineSwipeDisabled = ref(Object.fromEntries(TimelineSwipeKeys.map(name => [
	name,
	computed({
		get: () => store.r.stpvDisabledTimelineSwipes.value.includes(name),
		set: (v) => {
			const val = store.s.stpvDisabledTimelineSwipes;
			if (v) {
				store.set('stpvDisabledTimelineSwipes', val.concat([name]));
			} else {
				store.set('stpvDisabledTimelineSwipes', val.filter(n => n !== name));
			}
		},
	}),
])));

/** @see https://developer.mozilla.org/zh-CN/docs/Web/API/FontData */
type FontData = {
	family: string,
	fullName: string,
	postscriptName: string,
	style: string
}

const customFontface = ref(miLocalStorage.getItem('customFontFaceName') ?? 'Arial');
const localFontsList = ref<FontData[]>([]);
const localFontsStatus = ref<'didnot' | 'asking' | 'accepted' | 'refused'>('didnot');

watch(customFontface, (v) => {
	miLocalStorage.setItem('customFontFaceName', v);
	defaultFont.value.update();
});

function getTranslatedTimelineName(name: string): string {
	return isBasicTimeline(name) ? i18n.ts._timelines[name] : (i18n.ts[name] as string);
}

function canQueryLocalFonts() {
	if (localFontsStatus.value === 'refused') return false;
	return 'queryLocalFonts' in window;
}

function isAskingLocalFonts() {
	if (localFontsList.value.length > 0) return false;
	if (localFontsStatus.value === 'didnot') {
		localFontsStatus.value = 'asking';
		getLocalFontList();
	}
	return localFontsStatus.value === 'asking';
}

async function getLocalFontList() {
	try {
		localFontsList.value = await (window as unknown as { queryLocalFonts: () => Promise<FontData[]> }).queryLocalFonts();
		localFontsStatus.value = 'accepted';
	} catch (err) {
		console.error(err);
		localFontsStatus.value = 'refused';
	}
}

// const headerActions = computed(() => []);

// const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts._stpvPlus.title,
	icon: 'ti ti-dots',
}));
</script>

<style lang="scss" module>
.customFontSelect {
	position: relative;
	cursor: pointer;
	appearance: none;
	-webkit-appearance: none;
	display: flex;
	align-items: center;
	height: 36px;
	width: 100%;
	margin: 0;
	padding: 0 12px;
	font: inherit;
	font-weight: normal;
	font-size: 1em;
	color: var(--MI_THEME-fg);
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-panel);
	border-radius: var(--MI-radius-sm);
	outline: none;
	box-shadow: none;
	box-sizing: border-box;
	transition: border-color 0.1s ease-out;

	&.inline {
		display: inline-block;
		margin: 0;
	}

	&.focused {
		> .inputCore {
			border-color: var(--MI_THEME-accent) !important;
			//box-shadow: 0 0 0 4px var(--MI_THEME-focus);
		}
	}

	&.disabled {
		opacity: 0.7;

		&,
		> .inputCore {
			cursor: not-allowed !important;
		}
	}

	&:focus {
		outline: none;
	}

	&:hover {
		> .inputCore {
			border-color: var(--MI_THEME-inputBorderHover) !important;
		}
	}
}

.emojiPickerPreview{
	width: 100% !important;
}
</style>
