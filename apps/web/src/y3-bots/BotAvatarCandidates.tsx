import type { BotAvatarCandidateId, BotAvatarProposal } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { Radio, RadioGroup } from "../components/ui/radio-group";
import { cn } from "../lib/utils";
import { BotAvatar } from "./BotAvatar";

export function BotAvatarCandidates({
  environmentId,
  proposal,
  selected,
  onSelect,
  disabled,
}: {
  environmentId: EnvironmentId;
  proposal: Pick<BotAvatarProposal, "proposalId" | "botId" | "candidates">;
  selected: BotAvatarCandidateId | null;
  onSelect: (id: BotAvatarCandidateId) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  return (
    <RadioGroup
      aria-label={gt`Avatar candidates`}
      value={selected ?? ""}
      disabled={disabled}
      onValueChange={(value) => {
        const match = proposal.candidates.find(({ candidateId }) => candidateId === value);
        if (match) onSelect(match.candidateId);
      }}
    >
      <div className="flex flex-wrap gap-2">
        {proposal.candidates.map(({ candidateId, assetId }, index) => (
          <label
            key={candidateId}
            className={cn(
              "flex cursor-pointer flex-wrap items-center gap-2 rounded-xl border p-2 text-xs",
              selected === candidateId && "border-primary bg-primary/10",
            )}
          >
            <Radio value={candidateId} />
            <BotAvatar
              avatar={{ kind: "image", assetId }}
              environmentId={environmentId}
              botId={proposal.botId}
              proposalId={proposal.proposalId}
              large
            />
            {gt`Option ${{ number: index + 1 }}`}
          </label>
        ))}
      </div>
    </RadioGroup>
  );
}
