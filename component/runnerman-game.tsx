"use client"

import type React from "react"
import { useCallback, useEffect, useRef, useState } from "react"

type GameState = "ready" | "playing" | "over"

// Logical game dimensions (canvas is scaled to fit its container)
const GAME_W = 900
const GAME_H = 360
const GROUND_Y = 300 // y of the ground line

const RUNNER_X = 120
const RUNNER_W = 48
const RUNNER_H = 64

const GRAVITY = 2400 // px / s^2
const JUMP_VELOCITY = -820 // px / s

type ObstacleKind = "hurdle" | "rock" | "bird"

type Obstacle = {
  kind: ObstacleKind
  x: number
  w: number
  h: number
  y: number // gap between the ground and the BOTTOM of the obstacle (0 = sits on ground)
  passed: boolean
  flap: number // wing animation phase (birds only)
}

type Difficulty = "easy" | "medium" | "hard"

type DifficultyConfig = {
  label: string
  startSpeed: number // initial world speed (px/s)
  accel: number // how fast the speed ramps up (px/s per s)
  gapBase: number // base seconds between obstacles
  gapRandom: number // extra random seconds between obstacles
  maxHurdleH: number // tallest hurdle possible
  birdChance: number // probability an obstacle is a bird
  rockChance: number // probability an obstacle is a rock
}

const DIFFICULTIES: Record<Difficulty, DifficultyConfig> = {
  easy: { label: "Easy", startSpeed: 260, accel: 3, gapBase: 1.2, gapRandom: 1.0, maxHurdleH: 55, birdChance: 0.15, rockChance: 0.2 },
  medium: { label: "Medium", startSpeed: 320, accel: 6, gapBase: 0.9, gapRandom: 0.9, maxHurdleH: 70, birdChance: 0.3, rockChance: 0.25 },
  hard: { label: "Hard", startSpeed: 400, accel: 10, gapBase: 0.65, gapRandom: 0.7, maxHurdleH: 85, birdChance: 0.4, rockChance: 0.3 },
}

type Theme = {
  sky: string
  ground: string
  prop: string // color for rocks / neutral scenery
  propDark: string
  hurdle: string
  ink: string
  cloud: string
}

type MapId = "meadow" | "desert" | "snow" | "night"

type MapConfig = {
  label: string
  emoji: string
  night: boolean // draw stars instead of clouds-only sky detail
  theme: Theme
}

const MAPS: Record<MapId, MapConfig> = {
  meadow: {
    label: "Meadow",
    emoji: "🌿",
    night: false,
    theme: { sky: "#cfeafe", ground: "#6a8f3c", prop: "#cdbfa6", propDark: "#8a7c5f", hurdle: "#b45309", ink: "#2b2a26", cloud: "#ffffff" },
  },
  desert: {
    label: "Desert",
    emoji: "🏜️",
    night: false,
    theme: { sky: "#fde8c4", ground: "#c8944a", prop: "#e0c48f", propDark: "#a9803f", hurdle: "#8a4b1f", ink: "#3d2a17", cloud: "#fff4e0" },
  },
  snow: {
    label: "Snow",
    emoji: "❄️",
    night: false,
    theme: { sky: "#dceef7", ground: "#eef4f8", prop: "#c4d4de", propDark: "#8ea6b4", hurdle: "#2f6f8f", ink: "#1c2833", cloud: "#ffffff" },
  },
  night: {
    label: "Night",
    emoji: "🌙",
    night: true,
    theme: { sky: "#1b2340", ground: "#2a2f4a", prop: "#4a5375", propDark: "#333a58", hurdle: "#e0a44b", ink: "#0d1122", cloud: "#4a5375" },
  },
}

type CharacterId = "male" | "female"

type CharacterConfig = {
  label: string
  emoji: string
  skin: string
  hair: string
  shirt: string
  shirtDark: string
  pants: string
  ponytail: boolean
}

const CHARACTERS: Record<CharacterId, CharacterConfig> = {
  male: {
    label: "Max",
    emoji: "🏃",
    skin: "#e8b48c",
    hair: "#3a2a1a",
    shirt: "#2563eb",
    shirtDark: "#1d4ed8",
    pants: "#1f2937",
    ponytail: false,
  },
  female: {
    label: "Mia",
    emoji: "🏃‍♀️",
    skin: "#f0c39c",
    hair: "#7a3b16",
    shirt: "#db2777",
    shirtDark: "#be185d",
    pants: "#334155",
    ponytail: true,
  },
}

export default function RunnerManGame() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [gameState, setGameState] = useState<GameState>("ready")
  const [score, setScore] = useState(0)
  const [best, setBest] = useState(0)
  const [difficulty, setDifficulty] = useState<Difficulty>("medium")
  const [mapId, setMapId] = useState<MapId>("meadow")
  const mapRef = useRef<MapConfig>(MAPS.meadow)
  useEffect(() => {
    mapRef.current = MAPS[mapId]
  }, [mapId])
  const [characterId, setCharacterId] = useState<CharacterId>("male")
  const charRef = useRef<CharacterConfig>(CHARACTERS.male)
  useEffect(() => {
    charRef.current = CHARACTERS[characterId]
  }, [characterId])
  const [muted, setMuted] = useState(false)
  const mutedRef = useRef(false)
  useEffect(() => {
    mutedRef.current = muted
  }, [muted])

  // ---- Sound (Web Audio, generated at runtime — no files needed) ----
  const audioRef = useRef<AudioContext | null>(null)
  const getAudio = useCallback(() => {
    if (typeof window === "undefined") return null
    if (!audioRef.current) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (Ctx) audioRef.current = new Ctx()
    }
    const ctx = audioRef.current
    if (ctx && ctx.state === "suspended") void ctx.resume()
    return ctx
  }, [])

  const playTone = useCallback(
    (opts: { freq: number; freqEnd?: number; dur: number; type?: OscillatorType; gain?: number; delay?: number }) => {
      if (mutedRef.current) return
      const ctx = audioRef.current
      if (!ctx) return
      const t0 = ctx.currentTime + (opts.delay ?? 0)
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = opts.type ?? "square"
      osc.frequency.setValueAtTime(opts.freq, t0)
      if (opts.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.freqEnd), t0 + opts.dur)
      const peak = opts.gain ?? 0.12
      gain.gain.setValueAtTime(0.0001, t0)
      gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur)
      osc.connect(gain).connect(ctx.destination)
      osc.start(t0)
      osc.stop(t0 + opts.dur + 0.02)
    },
    [],
  )

  const playJump = useCallback(() => playTone({ freq: 340, freqEnd: 720, dur: 0.18, type: "square", gain: 0.1 }), [playTone])
  const playScore = useCallback(() => playTone({ freq: 880, freqEnd: 1240, dur: 0.1, type: "triangle", gain: 0.08 }), [playTone])
  const playOver = useCallback(() => {
    playTone({ freq: 400, freqEnd: 120, dur: 0.5, type: "sawtooth", gain: 0.12 })
    playTone({ freq: 200, freqEnd: 60, dur: 0.6, type: "square", gain: 0.08, delay: 0.08 })
  }, [playTone])

  // Mutable game data kept in a ref so the animation loop isn't recreated.
  const game = useRef({
    runnerY: 0, // offset above ground (0 = on ground)
    runnerV: 0,
    onGround: true,
    obstacles: [] as Obstacle[],
    spawnTimer: 0,
    speed: 320, // px / s
    distance: 0,
    score: 0,
    legPhase: 0,
    state: "ready" as GameState,
    cfg: DIFFICULTIES.medium,
  })

  const rafRef = useRef<number | null>(null)
  const lastTimeRef = useRef<number>(0)

  const resetGame = useCallback((diff: Difficulty) => {
    const g = game.current
    const cfg = DIFFICULTIES[diff]
    g.cfg = cfg
    g.runnerY = 0
    g.runnerV = 0
    g.onGround = true
    g.obstacles = []
    g.spawnTimer = 0.8
    g.speed = cfg.startSpeed
    g.distance = 0
    g.score = 0
    g.legPhase = 0
  }, [])

  const startGame = useCallback(
    (diff: Difficulty) => {
      getAudio()
      resetGame(diff)
      game.current.state = "playing"
      setScore(0)
      setGameState("playing")
    },
    [resetGame, getAudio],
  )

  const jump = useCallback(() => {
    const g = game.current
    if (g.state === "playing") {
      if (g.onGround) {
        g.runnerV = JUMP_VELOCITY
        g.onGround = false
        playJump()
      }
    } else {
      startGame(difficulty)
    }
  }, [startGame, difficulty, playJump])

  // Keyboard controls
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "ArrowUp" || e.key === "w" || e.key === "W") {
        e.preventDefault()
        jump()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [jump])

  // Main game loop
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const readTheme = (): Theme => mapRef.current.theme

    const spawnObstacle = (g: typeof game.current) => {
      const cfg = g.cfg
      const roll = Math.random()
      let kind: ObstacleKind = "hurdle"
      if (roll < cfg.birdChance) kind = "bird"
      else if (roll < cfg.birdChance + cfg.rockChance) kind = "rock"

      if (kind === "bird") {
        // Two flight heights: a low bird you must jump over, or a high bird
        // you must stay grounded to avoid.
        const high = Math.random() < 0.5
        const y = high ? 70 : 6
        g.obstacles.push({ kind, x: GAME_W + 40, w: 40, h: 24, y, passed: false, flap: 0 })
      } else if (kind === "rock") {
        const h = 26 + Math.random() * 22
        g.obstacles.push({ kind, x: GAME_W + 40, w: 34 + Math.random() * 18, h, y: 0, passed: false, flap: 0 })
      } else {
        const h = 30 + Math.random() * (cfg.maxHurdleH - 30)
        g.obstacles.push({ kind, x: GAME_W + 40, w: 20 + Math.random() * 16, h, y: 0, passed: false, flap: 0 })
      }
    }

    const loop = (time: number) => {
      const g = game.current
      if (!lastTimeRef.current) lastTimeRef.current = time
      let dt = (time - lastTimeRef.current) / 1000
      lastTimeRef.current = time
      if (dt > 0.05) dt = 0.05 // clamp on tab refocus

      const theme = readTheme()

      if (g.state === "playing") {
        // Physics
        g.runnerV += GRAVITY * dt
        g.runnerY += g.runnerV * dt
        if (g.runnerY >= 0) {
          g.runnerY = 0
          g.runnerV = 0
          g.onGround = true
        }

        // Move world
        g.distance += g.speed * dt
        g.speed += g.cfg.accel * dt // gradually speed up
        g.legPhase += dt * (g.speed / 30)

        // Spawn obstacles
        g.spawnTimer -= dt
        if (g.spawnTimer <= 0) {
          spawnObstacle(g)
          const minGap = Math.max(g.cfg.gapBase, 260 / g.speed)
          g.spawnTimer = minGap + Math.random() * g.cfg.gapRandom
        }

        // Update obstacles + scoring
        for (const obs of g.obstacles) {
          obs.x -= g.speed * dt
          if (obs.kind === "bird") obs.flap += dt * 12
          if (!obs.passed && obs.x + obs.w < RUNNER_X) {
            obs.passed = true
            g.score += 1
            setScore(g.score)
            playScore()
          }
        }
        g.obstacles = g.obstacles.filter((o) => o.x + o.w > -20)

        // Collision
        const runnerTop = GROUND_Y - RUNNER_H + g.runnerY
        const runnerBottom = GROUND_Y + g.runnerY
        const runnerLeft = RUNNER_X + 8
        const runnerRight = RUNNER_X + RUNNER_W - 6
        for (const obs of g.obstacles) {
          const oLeft = obs.x
          const oRight = obs.x + obs.w
          const oBottom = GROUND_Y - obs.y
          const oTop = oBottom - obs.h
          if (runnerRight > oLeft && runnerLeft < oRight && runnerBottom > oTop && runnerTop < oBottom) {
            g.state = "over"
            setGameState("over")
            playOver()
            setBest((b) => Math.max(b, g.score))
          }
        }
      }

      // ---- Draw ----
      // Sky
      ctx.fillStyle = theme.sky
      ctx.fillRect(0, 0, GAME_W, GAME_H)

      // Stars (night maps only) — twinkle via distance-driven alpha
      if (mapRef.current.night) {
        ctx.save()
        ctx.fillStyle = "#ffffff"
        for (let i = 0; i < 24; i++) {
          const sx = (i * 137.5) % GAME_W
          const sy = 24 + ((i * 53) % 180)
          const tw = 0.4 + 0.6 * Math.abs(Math.sin(g.distance * 0.01 + i))
          ctx.globalAlpha = tw
          ctx.fillRect(sx, sy, 2, 2)
        }
        ctx.restore()
      }

      // Clouds (parallax)
      ctx.fillStyle = theme.cloud
      const cloudOffset = (g.distance * 0.2) % (GAME_W + 200)
      for (let i = 0; i < 3; i++) {
        const cx = ((i * 340 - cloudOffset + GAME_W + 200) % (GAME_W + 200)) - 100
        const cy = 60 + i * 28
        drawCloud(ctx, cx, cy)
      }

      // Ground
      ctx.fillStyle = theme.ground
      ctx.fillRect(0, GROUND_Y, GAME_W, GAME_H - GROUND_Y)
      // Ground surface line detail (moving dashes)
      ctx.strokeStyle = theme.cloud
      ctx.globalAlpha = 0.25
      ctx.lineWidth = 3
      const dashOffset = g.distance % 40
      ctx.beginPath()
      for (let x = -dashOffset; x < GAME_W; x += 40) {
        ctx.moveTo(x, GROUND_Y + 14)
        ctx.lineTo(x + 20, GROUND_Y + 14)
      }
      ctx.stroke()
      ctx.globalAlpha = 1

      // Obstacles
      for (const obs of g.obstacles) {
        if (obs.kind === "bird") drawBird(ctx, obs, theme)
        else if (obs.kind === "rock") drawRock(ctx, obs, theme)
        else drawHurdle(ctx, obs, theme.hurdle, theme.ink)
      }

      // Runner
      drawRunner(ctx, g.runnerY, g.legPhase, g.onGround, charRef.current, theme.ink)

      rafRef.current = requestAnimationFrame(loop)
    }

    rafRef.current = requestAnimationFrame(loop)
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      lastTimeRef.current = 0
    }
  }, [playScore, playOver])

  const handlePointer = (e: React.PointerEvent) => {
    e.preventDefault()
    jump()
  }

  return (
    <div className="flex w-full max-w-4xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-2xl" aria-hidden>
            🏃
          </span>
          <h1 className="text-balance text-xl font-bold tracking-tight text-foreground sm:text-2xl">RunnerMan</h1>
        </div>
        <div className="flex items-center gap-4 font-mono text-sm">
          <span className="hidden text-muted-foreground sm:inline">
            Runner <span className="font-bold text-foreground">{CHARACTERS[characterId].label}</span>
          </span>
          <span className="hidden text-muted-foreground sm:inline">
            Map <span className="font-bold text-foreground">{MAPS[mapId].label}</span>
          </span>
          <span className="hidden text-muted-foreground sm:inline">
            Mode <span className="font-bold text-foreground">{DIFFICULTIES[difficulty].label}</span>
          </span>
          <span className="text-muted-foreground">
            Score <span className="font-bold text-foreground">{score}</span>
          </span>
          <span className="text-muted-foreground">
            Best <span className="font-bold text-foreground">{best}</span>
          </span>
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-pressed={muted}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            className="rounded-md border border-border bg-secondary px-2 py-1 text-secondary-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
          >
            {muted ? <SpeakerOffIcon /> : <SpeakerOnIcon />}
          </button>
        </div>
      </div>

      <div
        className="relative w-full cursor-pointer overflow-hidden rounded-xl border border-border shadow-sm"
        onPointerDown={handlePointer}
        role="button"
        tabIndex={0}
        aria-label="Game area. Press space, tap, or click to make the runner jump."
        onKeyDown={(e) => {
          if (e.key === "Enter") jump()
        }}
      >
        <canvas
          ref={canvasRef}
          width={GAME_W}
          height={GAME_H}
          className="block h-auto w-full select-none"
          style={{ touchAction: "none" }}
        />

        {gameState !== "playing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-foreground/40 px-6 text-center backdrop-blur-[2px]">
            {gameState === "ready" ? (
              <>
                <p className="text-balance text-2xl font-bold text-background">Ready, set, run!</p>
                <p className="max-w-sm text-pretty text-sm text-background/80">
                  Jump over hurdles, rocks, and low birds. Stay grounded to slip under the high birds!
                </p>
              </>
            ) : (
              <>
                <p className="text-3xl font-bold text-background">Game Over</p>
                <p className="text-sm text-background/80">
                  You cleared <span className="font-bold text-background">{score}</span> obstacle
                  {score === 1 ? "" : "s"}.
                </p>
              </>
            )}
            <div
              className="mt-1 flex flex-col items-center gap-2"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <span className="text-xs font-medium uppercase tracking-wide text-background/70">Runner</span>
              <div className="flex gap-2" role="group" aria-label="Select character">
                {(Object.keys(CHARACTERS) as CharacterId[]).map((key) => {
                  const active = characterId === key
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCharacterId(key)}
                      className={`flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${
                        active
                          ? "bg-background text-foreground ring-2 ring-primary"
                          : "bg-background/20 text-background hover:bg-background/30"
                      }`}
                    >
                      <span aria-hidden>{CHARACTERS[key].emoji}</span>
                      {CHARACTERS[key].label}
                    </button>
                  )
                })}
              </div>

              <span className="mt-2 text-xs font-medium uppercase tracking-wide text-background/70">Difficulty</span>
              <div className="flex gap-2" role="group" aria-label="Select difficulty">
                {(Object.keys(DIFFICULTIES) as Difficulty[]).map((key) => {
                  const active = difficulty === key
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDifficulty(key)}
                      className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${
                        active
                          ? "bg-background text-foreground"
                          : "bg-background/20 text-background hover:bg-background/30"
                      }`}
                    >
                      {DIFFICULTIES[key].label}
                    </button>
                  )
                })}
              </div>

              <span className="mt-2 text-xs font-medium uppercase tracking-wide text-background/70">Map</span>
              <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Select map">
                {(Object.keys(MAPS) as MapId[]).map((key) => {
                  const active = mapId === key
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMapId(key)}
                      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                        active
                          ? "bg-background text-foreground ring-2 ring-primary"
                          : "bg-background/20 text-background hover:bg-background/30"
                      }`}
                    >
                      <span aria-hidden>{MAPS[key].emoji}</span>
                      {MAPS[key].label}
                    </button>
                  )
                })}
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                startGame(difficulty)
              }}
              className="mt-1 rounded-lg bg-primary px-6 py-2.5 font-semibold text-primary-foreground transition-transform hover:scale-105 active:scale-95"
            >
              {gameState === "ready" ? "Start Game" : "Play Again"}
            </button>
          </div>
        )}
      </div>

      <p className="text-center text-sm text-muted-foreground">
        Tap the screen or press <kbd className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">Space</kbd> /{" "}
        <kbd className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">↑</kbd> to jump
      </p>
    </div>
  )
}

// ---------- Icons ----------

function SpeakerOnIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  )
}

function SpeakerOffIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <line x1="23" y1="9" x2="17" y2="15" />
      <line x1="17" y1="9" x2="23" y2="15" />
    </svg>
  )
}

// ---------- Drawing helpers ----------

function drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save()
  ctx.globalAlpha = 0.9
  ctx.beginPath()
  ctx.arc(x, y, 18, 0, Math.PI * 2)
  ctx.arc(x + 22, y + 4, 22, 0, Math.PI * 2)
  ctx.arc(x + 48, y, 16, 0, Math.PI * 2)
  ctx.arc(x + 24, y - 10, 16, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawHurdle(ctx: CanvasRenderingContext2D, obs: Obstacle, color: string, ink: string) {
  const x = obs.x
  const top = GROUND_Y - obs.h
  // legs
  ctx.strokeStyle = ink
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(x + 4, GROUND_Y)
  ctx.lineTo(x + obs.w / 2, top + 6)
  ctx.moveTo(x + obs.w - 4, GROUND_Y)
  ctx.lineTo(x + obs.w / 2, top + 6)
  ctx.stroke()
  // bar
  ctx.fillStyle = color
  ctx.fillRect(x - 2, top, obs.w + 4, 10)
  ctx.fillStyle = ink
  ctx.globalAlpha = 0.15
  ctx.fillRect(x - 2, top + 6, obs.w + 4, 4)
  ctx.globalAlpha = 1
}

function drawRock(ctx: CanvasRenderingContext2D, obs: Obstacle, theme: { prop: string; ink: string }) {
  const x = obs.x
  const w = obs.w
  const h = obs.h
  const baseY = GROUND_Y
  ctx.save()
  ctx.fillStyle = theme.prop
  ctx.beginPath()
  ctx.moveTo(x, baseY)
  ctx.lineTo(x + w * 0.15, baseY - h * 0.7)
  ctx.lineTo(x + w * 0.45, baseY - h)
  ctx.lineTo(x + w * 0.75, baseY - h * 0.75)
  ctx.lineTo(x + w, baseY)
  ctx.closePath()
  ctx.fill()
  // shading
  ctx.fillStyle = theme.ink
  ctx.globalAlpha = 0.18
  ctx.beginPath()
  ctx.moveTo(x + w * 0.45, baseY - h)
  ctx.lineTo(x + w * 0.75, baseY - h * 0.75)
  ctx.lineTo(x + w, baseY)
  ctx.lineTo(x + w * 0.55, baseY)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawBird(ctx: CanvasRenderingContext2D, obs: Obstacle, theme: { ink: string; hurdle: string; cloud: string }) {
  const cx = obs.x + obs.w / 2
  const cy = GROUND_Y - obs.y - obs.h / 2
  const wing = Math.sin(obs.flap) * 10
  ctx.save()
  // body
  ctx.fillStyle = theme.ink
  ctx.beginPath()
  ctx.ellipse(cx, cy, 12, 8, 0, 0, Math.PI * 2)
  ctx.fill()
  // wings
  ctx.strokeStyle = theme.ink
  ctx.lineWidth = 4
  ctx.lineCap = "round"
  ctx.beginPath()
  ctx.moveTo(cx, cy)
  ctx.lineTo(cx - 16, cy - wing)
  ctx.moveTo(cx, cy)
  ctx.lineTo(cx + 16, cy - wing)
  ctx.stroke()
  // beak
  ctx.fillStyle = theme.hurdle
  ctx.beginPath()
  ctx.moveTo(cx + 11, cy - 2)
  ctx.lineTo(cx + 20, cy)
  ctx.lineTo(cx + 11, cy + 3)
  ctx.closePath()
  ctx.fill()
  // eye
  ctx.fillStyle = theme.cloud
  ctx.beginPath()
  ctx.arc(cx + 5, cy - 2, 1.8, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

// Side-view human runner facing right. Animated running legs/arms, tucked
// pose while airborne. Differs by character palette and hair (ponytail).
function drawRunner(
  ctx: CanvasRenderingContext2D,
  offsetY: number,
  legPhase: number,
  onGround: boolean,
  char: CharacterConfig,
  ink: string,
) {
  const feetY = GROUND_Y + offsetY
  const cx = RUNNER_X + RUNNER_W / 2 // horizontal center of the runner
  const hipY = feetY - 26
  const shoulderX = cx + 4 // slight forward lean
  const shoulderY = hipY - 24
  const headR = 9
  const headCX = shoulderX + 2
  const headCY = shoulderY - headR - 1

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  // --- Legs (pants) ---
  ctx.strokeStyle = char.pants
  ctx.lineWidth = 8
  if (onGround) {
    const swing = Math.sin(legPhase) * 15
    const kneeBend = Math.max(0, Math.cos(legPhase)) * 6
    // back leg
    ctx.beginPath()
    ctx.moveTo(cx, hipY)
    ctx.lineTo(cx - swing, feetY - kneeBend)
    ctx.stroke()
    // front leg
    ctx.beginPath()
    ctx.moveTo(cx, hipY)
    ctx.lineTo(cx + swing, feetY)
    ctx.stroke()
    // shoes
    ctx.strokeStyle = ink
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(cx - swing, feetY - kneeBend)
    ctx.lineTo(cx - swing + 7, feetY - kneeBend)
    ctx.moveTo(cx + swing, feetY)
    ctx.lineTo(cx + swing + 7, feetY)
    ctx.stroke()
  } else {
    // tucked / split jump pose
    ctx.beginPath()
    ctx.moveTo(cx, hipY)
    ctx.lineTo(cx + 12, feetY - 6) // front knee up
    ctx.moveTo(cx, hipY)
    ctx.lineTo(cx - 12, feetY - 2) // back leg trailing
    ctx.stroke()
    ctx.strokeStyle = ink
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(cx + 12, feetY - 6)
    ctx.lineTo(cx + 19, feetY - 6)
    ctx.moveTo(cx - 12, feetY - 2)
    ctx.lineTo(cx - 5, feetY - 2)
    ctx.stroke()
  }

  // --- Torso (shirt) ---
  ctx.strokeStyle = char.shirt
  ctx.lineWidth = 14
  ctx.beginPath()
  ctx.moveTo(cx, hipY)
  ctx.lineTo(shoulderX, shoulderY)
  ctx.stroke()

  // --- Back arm (behind torso, drawn slightly darker) ---
  const armSwing = onGround ? Math.sin(legPhase + Math.PI) * 13 : 12
  ctx.strokeStyle = char.shirtDark
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.moveTo(shoulderX, shoulderY + 3)
  ctx.lineTo(shoulderX - armSwing, shoulderY + 16)
  ctx.stroke()
  // back hand
  ctx.fillStyle = char.skin
  ctx.beginPath()
  ctx.arc(shoulderX - armSwing, shoulderY + 16, 3, 0, Math.PI * 2)
  ctx.fill()

  // --- Head ---
  ctx.fillStyle = char.skin
  ctx.beginPath()
  ctx.arc(headCX, headCY, headR, 0, Math.PI * 2)
  ctx.fill()

  // --- Hair ---
  ctx.fillStyle = char.hair
  if (char.ponytail) {
    // top cap
    ctx.beginPath()
    ctx.arc(headCX, headCY - 1, headR + 1, Math.PI * 1.05, Math.PI * 2.05)
    ctx.fill()
    // ponytail trailing behind
    ctx.beginPath()
    ctx.moveTo(headCX - headR + 1, headCY - 3)
    ctx.quadraticCurveTo(headCX - headR - 12, headCY + 2, headCX - headR - 8, headCY + 12)
    ctx.quadraticCurveTo(headCX - headR - 2, headCY + 4, headCX - headR + 2, headCY + 2)
    ctx.closePath()
    ctx.fill()
  } else {
    // short hair cap
    ctx.beginPath()
    ctx.arc(headCX, headCY - 1, headR + 1, Math.PI * 1.05, Math.PI * 2.0)
    ctx.fill()
    ctx.fillRect(headCX - headR - 1, headCY - 3, 4, 4)
  }

  // --- Face (eye, facing right) ---
  ctx.fillStyle = ink
  ctx.beginPath()
  ctx.arc(headCX + 4, headCY, 1.8, 0, Math.PI * 2)
  ctx.fill()

  // --- Front arm (in front of torso) ---
  ctx.strokeStyle = char.skin
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.moveTo(shoulderX, shoulderY + 3)
  ctx.lineTo(shoulderX + armSwing, shoulderY + 16)
  ctx.stroke()
  // front hand
  ctx.fillStyle = char.skin
  ctx.beginPath()
  ctx.arc(shoulderX + armSwing, shoulderY + 16, 3.5, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}
