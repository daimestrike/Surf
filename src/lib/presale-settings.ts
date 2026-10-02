import { prisma } from "./prisma";

export const DEFAULT_PRESALE_SETTINGS = {
  replacePrevious: true,
  peopleCarousel: true,
  followupEnabled: false,
  followupHours: 24,
  followupText: "",
  waitingEnabled: false,
  waitingHours: 3,
  waitingText: "",
  waitingShowPeople: true,
};

export type PresaleSettingsData = typeof DEFAULT_PRESALE_SETTINGS & { botId: string };

export async function loadPresaleSettings(botId: string): Promise<PresaleSettingsData> {
  return await prisma.presaleSettings.findUnique({ where: { botId } }) ?? { botId, ...DEFAULT_PRESALE_SETTINGS };
}
