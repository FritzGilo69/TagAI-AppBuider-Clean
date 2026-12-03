import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Video } from 'lucide-react';

interface CinematicMotionCanvasProps {
  prompt: string;
  fps?: number;
  motionIntensity?: number;
  durationSeconds?: number;
  cameraMotion?: string;
}

export const CinematicMotionCanvas: React.FC<CinematicMotionCanvasProps> = ({
  prompt,
  fps = 24,
  motionIntensity = 6.5,
  durationSeconds = 5,
  cameraMotion = 'Drone push-in with 45° orbit tracking',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const animFrameRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = (canvas.width = canvas.parentElement?.clientWidth || 640);
    let height = (canvas.height = canvas.parentElement?.clientHeight || 360);

    // Dynamic particle pool for volumetric motion simulation
    const particleCount = 45;
    const particles = Array.from({ length: particleCount }).map(() => ({
      x: Math.random() * width,
      y: Math.random() * height,
      size: Math.random() * 2.5 + 0.5,
      speedX: (Math.random() - 0.5) * (motionIntensity * 0.4),
      speedY: (Math.random() - 0.5) * (motionIntensity * 0.4) - 0.2,
      opacity: Math.random() * 0.7 + 0.2,
    }));

    const startTimestamp = performance.now();
    let currentElapsed = 0;

    const render = (now: number) => {
      if (isPlaying) {
        currentElapsed = ((now - startTimestamp) / 1000) % durationSeconds;
        setCurrentTime(currentElapsed);
      }

      const progress = currentElapsed / durationSeconds; // 0 to 1
      const cameraZoom = 1 + progress * 0.25;
      const cameraPan = Math.sin(progress * Math.PI) * 20;

      // 1. Clear background with dynamic cinematic dark gradient
      const bgGrad = ctx.createLinearGradient(0, 0, width, height);
      bgGrad.addColorStop(0, '#0a0d16');
      bgGrad.addColorStop(0.5, '#12182b');
      bgGrad.addColorStop(1, '#080a10');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      ctx.save();
      ctx.translate(width / 2 + cameraPan, height / 2);
      ctx.scale(cameraZoom, cameraZoom);
      ctx.translate(-width / 2, -height / 2);

      // 2. Horizon Glow / Atmospheric Volumetric Ray
      const sunY = height * 0.45;
      const rayGrad = ctx.createRadialGradient(
        width / 2,
        sunY,
        10,
        width / 2,
        sunY,
        width * 0.8
      );
      rayGrad.addColorStop(0, 'rgba(99, 102, 241, 0.45)');
      rayGrad.addColorStop(0.3, 'rgba(139, 92, 246, 0.2)');
      rayGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rayGrad;
      ctx.fillRect(0, 0, width, height);

      // 3. Grid / Terrain / Motion Plane
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.15)';
      ctx.lineWidth = 1;
      const gridOffset = (progress * 80 * (motionIntensity / 5)) % 40;
      for (let y = height * 0.5; y < height; y += 18) {
        ctx.beginPath();
        ctx.moveTo(0, y + gridOffset);
        ctx.lineTo(width, y + gridOffset);
        ctx.stroke();
      }

      // Vanishing perspective lines
      for (let x = -width; x <= width * 2; x += 60) {
        ctx.beginPath();
        ctx.moveTo(width / 2, height * 0.45);
        ctx.lineTo(x, height);
        ctx.stroke();
      }

      // 4. Volumetric Light Beams (Anamorphic Streak)
      ctx.save();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.beginPath();
      ctx.ellipse(width / 2, sunY, width * 0.45, 12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 5. Floating Dust / Motion particles
      particles.forEach((p) => {
        p.x += p.speedX;
        p.y += p.speedY;
        if (p.x < 0) p.x = width;
        if (p.x > width) p.x = 0;
        if (p.y < 0) p.y = height;
        if (p.y > height) p.y = 0;

        ctx.fillStyle = `rgba(226, 232, 240, ${p.opacity * (0.5 + Math.sin(progress * 10) * 0.2)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      });

      ctx.restore();

      // 6. Camera HUD / Viewfinder Overlay
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1;

      // Corner brackets
      const bSize = 14;
      const pad = 16;
      // Top Left
      ctx.beginPath();
      ctx.moveTo(pad, pad + bSize);
      ctx.lineTo(pad, pad);
      ctx.lineTo(pad + bSize, pad);
      ctx.stroke();

      // Top Right
      ctx.beginPath();
      ctx.moveTo(width - pad - bSize, pad);
      ctx.lineTo(width - pad, pad);
      ctx.lineTo(width - pad, pad + bSize);
      ctx.stroke();

      // Bottom Left
      ctx.beginPath();
      ctx.moveTo(pad, height - pad - bSize);
      ctx.lineTo(pad, height - pad);
      ctx.lineTo(pad + bSize, height - pad);
      ctx.stroke();

      // Bottom Right
      ctx.beginPath();
      ctx.moveTo(width - pad - bSize, height - pad);
      ctx.lineTo(width - pad, height - pad);
      ctx.lineTo(width - pad, height - pad - bSize);
      ctx.stroke();

      // Center crosshair
      ctx.beginPath();
      ctx.moveTo(width / 2 - 8, height / 2);
      ctx.lineTo(width / 2 + 8, height / 2);
      ctx.moveTo(width / 2, height / 2 - 8);
      ctx.lineTo(width / 2, height / 2 + 8);
      ctx.stroke();

      // Telemetry HUD text
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
      ctx.fillText(`REC [${(progress * 100).toFixed(0)}%]`, pad + 20, pad + 12);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.8)';
      ctx.fillText(`TC: 00:0${Math.floor(currentElapsed)}:${Math.floor((currentElapsed % 1) * fps).toString().padStart(2, '0')}`, width - pad - 110, pad + 12);
      ctx.fillText(`6-DoF: ${cameraMotion.slice(0, 28)}`, pad + 20, height - pad - 6);

      animFrameRef.current = requestAnimationFrame(render);
    };

    animFrameRef.current = requestAnimationFrame(render);

    const handleResize = () => {
      if (!canvas || !canvas.parentElement) return;
      width = canvas.width = canvas.parentElement.clientWidth;
      height = canvas.height = canvas.parentElement.clientHeight || 360;
    };
    window.addEventListener('resize', handleResize);

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      window.removeEventListener('resize', handleResize);
    };
  }, [isPlaying, fps, motionIntensity, durationSeconds, cameraMotion]);

  return (
    <div className="relative w-full h-full min-h-[260px] max-h-[360px] bg-black rounded-[8px] overflow-hidden flex flex-col justify-end select-none group">
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-cover" />

      {/* Control bar overlay at bottom */}
      <div className="relative z-10 px-3 py-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex items-center justify-between text-[11px] font-mono text-[var(--text)]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPlaying(!isPlaying)}
            className="p-1 rounded-[4px] bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
            title={isPlaying ? 'Pause simulation' : 'Play simulation'}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
          </button>
          <button
            type="button"
            onClick={() => setCurrentTime(0)}
            className="p-1 rounded-[4px] bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
            title="Rewind to start"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <span className="text-[10px] text-cyan-400 font-bold">
            60 FPS PROCEDURAL MOTION
          </span>
        </div>

        <div className="flex items-center gap-2 text-[10px] text-[var(--muted)]">
          <span>{currentTime.toFixed(1)}s / {durationSeconds}.0s</span>
          <span className="px-1.5 py-0.5 rounded-[4px] bg-cyan-500/20 text-cyan-300 font-bold">
            Simulated
          </span>
        </div>
      </div>
    </div>
  );
};
