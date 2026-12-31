import type { BotChat, BotDetail } from "@t3tools/contracts/y3Bots";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { T } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import type { ExtraTimelineItem } from "../components/chat/MessagesTimeline.logic";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { BotCard, BotTime } from "./BotControls";
import { BotStatusBadge } from "./BotStatusAlerts";

export function botHomeJobReportItems(
  detail: BotDetail,
  chat: BotChat,
  jobReportLabel: (id: ProjectId | undefined) => string,
  chatLabel: (chat: BotChat) => string,
  onOpen: (chat: BotChat) => void,
): readonly ExtraTimelineItem[] {
  if (chat.kind !== "home" || !detail.homeJobReports?.length) return [];
  const jobs = new Map(
    detail.chats.filter(({ kind }) => kind === "job").map((job) => [job.id, job]),
  );
  return detail.homeJobReports
    .filter((report) => report.botId === detail.bot.id)
    .map((report) => {
      const job = jobs.get(report.jobChatId);
      return {
        id: `bot-job-report:${report.reportId}`,
        createdAt: report.createdAt,
        content: (
          <BotCard>
            <article className="grid gap-2 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1">
                  <BotStatusBadge
                    job
                    status={
                      report.eventKind === "failed" && report.blockedReason != null
                        ? "blocked"
                        : report.eventKind
                    }
                  />
                  {!job ? (
                    <Badge size="sm" variant="secondary">
                      <T>Job Chat deleted</T>
                    </Badge>
                  ) : job.status === "archived" ? (
                    <BotStatusBadge status="archived" />
                  ) : null}
                </div>
                <span className="text-xs text-muted-foreground">
                  <BotTime value={report.createdAt} />
                </span>
              </div>
              <div className="min-w-0">
                <h3 className="break-words font-semibold">{job?.title ?? report.jobTitle}</h3>
                <p className="text-xs text-muted-foreground">
                  {job ? chatLabel(job) : jobReportLabel(report.projectId)}
                </p>
              </div>
              {report.summary && (
                <p className="whitespace-pre-wrap break-words">{report.summary}</p>
              )}
              {job && (
                <div>
                  <Button size="sm" variant="outline" onClick={() => onOpen(job)}>
                    <T>Open Job Chat</T>
                    <ArrowUpRightIcon aria-hidden />
                  </Button>
                </div>
              )}
            </article>
          </BotCard>
        ),
      };
    });
}
