import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { RiskyDiceScene } from "../scene/RiskyDiceScene";
import type { CameraPreset, DiceFinish, DiceOutcomeType, RollPhase } from "../types/dice";

export interface RiskyDiceViewportHandle {
  beginLift: () => void;
  rollDice: (outcome: DiceOutcomeType) => void;
  prepareDice: () => void;
  setCameraPreset: (preset: CameraPreset) => void;
}

interface RiskyDiceViewportProps {
  finish: DiceFinish;
  cameraPreset: CameraPreset;
  disabled?: boolean;
  onPhaseChange: (phase: RollPhase) => void;
  onSettled: () => void;
  onStageClick?: () => void;
}

export const RiskyDiceViewport = forwardRef<RiskyDiceViewportHandle, RiskyDiceViewportProps>(
  function RiskyDiceViewport({ finish, cameraPreset, disabled, onPhaseChange, onSettled, onStageClick }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const sceneRef = useRef<RiskyDiceScene | null>(null);
    const onPhaseChangeRef = useRef(onPhaseChange);
    const onSettledRef = useRef(onSettled);
    onPhaseChangeRef.current = onPhaseChange;
    onSettledRef.current = onSettled;

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const scene = new RiskyDiceScene(
        el,
        finish,
        cameraPreset,
        (phase) => onPhaseChangeRef.current(phase),
        () => onSettledRef.current()
      );
      sceneRef.current = scene;
      return () => {
        scene.dispose();
        sceneRef.current = null;
      };
      // Mount WebGL canvas once
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      sceneRef.current?.setFinish(finish);
    }, [finish]);

    useImperativeHandle(
      ref,
      () => ({
        beginLift: () => sceneRef.current?.beginLift(),
        rollDice: (outcome: DiceOutcomeType) => sceneRef.current?.rollDice(outcome),
        prepareDice: () => sceneRef.current?.prepareDice(),
        setCameraPreset: (preset: CameraPreset) => sceneRef.current?.setCameraPreset(preset),
      }),
      []
    );

    return (
      <div
        ref={containerRef}
        onClick={() => {
          if (!disabled) onStageClick?.();
        }}
        title={disabled ? undefined : "點擊盤面直接擲出風險骰子"}
        className={`h-full w-full ${disabled ? "cursor-default" : "cursor-pointer"}`}
      />
    );
  }
);
