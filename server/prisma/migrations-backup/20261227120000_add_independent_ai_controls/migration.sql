ALTER TABLE "Match"
  ADD COLUMN "aiChatModerationEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "aiAskEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "aiCommentaryEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "aiInningsSummaryEnabled" BOOLEAN NOT NULL DEFAULT true;
