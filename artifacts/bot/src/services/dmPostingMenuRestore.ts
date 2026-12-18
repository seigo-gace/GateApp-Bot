/** Restore the adopted DM posting menu (11 buttons) on the same Bot message — no URL hop, no extra copy. */
import type { Context } from "telegraf";
import type { Telegram } from "telegraf";
import { bareStartPostingExtra, defaultBareStartChatId } from "./dmBareStartPostingMenu.js";
import {POSTING_MENU_SCREEN_TEXT} from "./menuPanelRenderer.js";
import { currentMenuOrigin } from "./menuOriginRepository.js";
import { currentTopicDmEntry } from "./topicDmEntry.js";
import { showWizardScreen } from "./dmWizardScreen.js";
import {
  bindDmPostingMenuScreenId,
  getDmPostingMenuScreenId,
} from "./dmPostingMenuScreenRepository.js";

export const DM_POSTING_MENU_SCREEN_TEXT = POSTING_MENU_SCREEN_TEXT;

async function postingMenuKeyboardForUser(userId: number) {
  const topic = await currentTopicDmEntry(userId);
  const origin = await currentMenuOrigin(userId);
  const chatId = defaultBareStartChatId(topic?.chatId ?? origin?.chatId ?? null);
  return bareStartPostingExtra(chatId);
}

/** Show or refresh the DM posting menu on the user's canonical screen (edit in place when possible). */
export async function presentDmPostingMenu(
  telegram: Telegram,
  userId: number,
  text: string,
  previousMessageId?: number,
): Promise<number> {
  const keyboard = await postingMenuKeyboardForUser(userId);
  const stored = await getDmPostingMenuScreenId(userId);
  const previous =
    (Number.isSafeInteger(previousMessageId) && Number(previousMessageId) > 0
      ? Number(previousMessageId)
      : undefined) ?? stored ?? undefined;
  const view = await showWizardScreen(telegram, userId, previous, text, keyboard);
  await bindDmPostingMenuScreenId(userId, view.messageId);
  return view.messageId;
}

export async function refreshDmPostingMenuScreen(
  telegram: Telegram,
  userId: number,
): Promise<boolean> {
  const stored = await getDmPostingMenuScreenId(userId);
  if (!stored) return false;
  try {
    const keyboard = await postingMenuKeyboardForUser(userId);
    const view = await showWizardScreen(
      telegram,
      userId,
      stored,
      DM_POSTING_MENU_SCREEN_TEXT,
      keyboard,
    );
    await bindDmPostingMenuScreenId(userId, view.messageId);
    return true;
  } catch {
    console.warn("GAYBBS_DM_POSTING_MENU_REFRESH_FAILED");
    return false;
  }
}

export async function editMessageToDmPostingMenu(
  ctx: Context,
  userId: number,
): Promise<void> {
  const keyboard = await postingMenuKeyboardForUser(userId);
  const callback=ctx.callbackQuery;
  const previous=callback&&"message" in callback?callback.message?.message_id:undefined;
  const view=await showWizardScreen(ctx.telegram,userId,previous,
   DM_POSTING_MENU_SCREEN_TEXT,keyboard);
  await bindDmPostingMenuScreenId(userId,view.messageId);
}
