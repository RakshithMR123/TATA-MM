import { Check } from 'lucide-react';
import { LOGISTICS_MILESTONES } from '../types/erp';

interface LogisticsStepperProps {
  currentStage: number;
  compact?: boolean;
}

export function LogisticsStepper({ currentStage, compact = false }: LogisticsStepperProps) {
  const safeStage = Math.min(5, Math.max(1, currentStage));
  const currentMilestone =
    LOGISTICS_MILESTONES.find((m) => m.stage === safeStage) ?? LOGISTICS_MILESTONES[0];
  const progressPercent = (safeStage / LOGISTICS_MILESTONES.length) * 100;

  if (compact) {
    return (
      <div className="min-w-[175px]">
        <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
          <span className="font-medium text-slate-800 truncate">
            {currentMilestone.label}
          </span>
          <span className="font-mono tabular-nums text-slate-500 shrink-0">
            {safeStage}/5
          </span>
        </div>
        <div className="h-1.5 w-full bg-slate-200 rounded-sm overflow-hidden">
          <div
            className={`h-full transition-all duration-200 ${
              safeStage === 5 ? 'bg-emerald-600' : 'bg-[#0070F2]'
            }`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
        <span className="font-medium text-slate-700">
          Milestone {safeStage} of 5 · {currentMilestone.label}
        </span>
        <span className="font-mono tabular-nums text-slate-600">
          {Math.round(progressPercent)}% Complete
        </span>
      </div>

      {/* Continuous progress bar */}
      <div className="h-2 w-full bg-slate-200 rounded-sm overflow-hidden mb-3">
        <div
          className={`h-full transition-all duration-200 ${
            safeStage === 5 ? 'bg-emerald-600' : 'bg-[#0070F2]'
          }`}
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* 5 named milestones */}
      <div className="grid grid-cols-5 gap-2">
        {LOGISTICS_MILESTONES.map((step) => {
          const isCompleted = safeStage > step.stage || (safeStage === 5 && step.stage === 5);
          const isActive = safeStage === step.stage && safeStage < 5;

          return (
            <div key={step.stage} className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5">
                <span
                  className={`w-5 h-5 rounded flex items-center justify-center text-[11px] font-mono font-semibold shrink-0 ${
                    isCompleted
                      ? 'bg-emerald-600 text-white'
                      : isActive
                        ? 'bg-[#0070F2] text-white'
                        : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {isCompleted ? <Check className="w-3 h-3" /> : step.stage}
                </span>
                <span
                  className={`text-xs truncate ${
                    isCompleted || isActive
                      ? 'font-medium text-slate-900'
                      : 'text-slate-500'
                  }`}
                  title={step.label}
                >
                  {step.shortLabel}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
