// Prevent default arrow/space scrolling on Poki iframe
window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', ' '].includes(e.key)) {
        e.preventDefault();
    }
}, { passive: false });

// Poki SDK Safe Wrapper (Works both on Poki and offline/local testing)
const PokiManager = {
    initialized: false,
    isPlaying: false,

    init() {
        if (window.PokiSDK && !this.initialized) {
            window.PokiSDK.init()
                .then(() => {
                    this.initialized = true;
                    window.PokiSDK.gameLoadingFinished();
                })
                .catch(() => {
                    // Adblock or local environment fallback
                    this.initialized = false;
                });
        }
    },

    gameplayStart() {
        if (this.initialized && !this.isPlaying) {
            this.isPlaying = true;
            window.PokiSDK.gameplayStart();
        }
    },

    gameplayStop() {
        if (this.initialized && this.isPlaying) {
            this.isPlaying = false;
            window.PokiSDK.gameplayStop();
        }
    },

    commercialBreak(callback) {
        if (this.initialized) {
            const wasMuted = AudioFX.muted;
            AudioFX.setTempMute(true);
            window.PokiSDK.commercialBreak()
                .then(() => {
                    AudioFX.setTempMute(wasMuted);
                    if (callback) callback();
                })
                .catch(() => {
                    AudioFX.setTempMute(wasMuted);
                    if (callback) callback();
                });
        } else if (callback) {
            callback();
        }
    }
};

// Web Audio API Synthesizer with Mute & Resume Support
const AudioFX = {
    ctx: null,
    muted: localStorage.getItem('bluebox_muted') === 'true',
    tempMuted: false,

    init() {
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) this.ctx = new AudioCtx();
        }
        if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
    },

    isSilent() {
        return this.muted || this.tempMuted || !this.ctx;
    },

    toggleMute() {
        this.muted = !this.muted;
        localStorage.setItem('bluebox_muted', this.muted);
        return this.muted;
    },

    setTempMute(state) {
        this.tempMuted = state;
    },

    playJump() {
        if (this.isSilent()) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(280, this.ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(580, this.ctx.currentTime + 0.08);
        gain.gain.setValueAtTime(0.15, this.ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.01, this.ctx.currentTime + 0.08);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start();
        osc.stop(this.ctx.currentTime + 0.08);
    },

    playEat() {
        if (this.isSilent()) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(520, this.ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1040, this.ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.2, this.ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.01, this.ctx.currentTime + 0.1);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start();
        osc.stop(this.ctx.currentTime + 0.1);
    },

    playGameOver() {
        if (this.isSilent()) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(320, this.ctx.currentTime);
        osc.frequency.linearRampToValueAtTime(80, this.ctx.currentTime + 0.35);
        gain.gain.setValueAtTime(0.25, this.ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.01, this.ctx.currentTime + 0.35);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start();
        osc.stop(this.ctx.currentTime + 0.35);
    }
};

// Canvas & Engine Elements
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const container = document.getElementById('game-container');

// UI Controls
const startScreen = document.getElementById('start-screen');
const gameOverScreen = document.getElementById('game-over-screen');
const tutorialModal = document.getElementById('tutorial-modal');
const tutorialOverlay = document.getElementById('tutorial-overlay');
const pauseOverlay = document.getElementById('pause-overlay');

const muteBtn = document.getElementById('mute-btn');
const startBtn = document.getElementById('start-btn');
const howToBtn = document.getElementById('how-to-btn');
const closeTutorialBtn = document.getElementById('close-tutorial-btn');
const restartBtn = document.getElementById('restart-btn');
const resumeBtn = document.getElementById('resume-btn');

const startBestScoreEl = document.getElementById('start-best-score');
const finalScoreEl = document.getElementById('final-score');
const finalBestScoreEl = document.getElementById('final-best-score');
const failReasonEl = document.getElementById('fail-reason');

// Sync initial mute icon
muteBtn.textContent = AudioFX.muted ? '🔇' : '🔊';

let width = 0;
let height = 0;

function getLaneX(laneIndex) {
    const laneWidth = width / 3;
    return (laneWidth * laneIndex) + (laneWidth / 2);
}

// Gameplay Physics Settings (calibrated for 60 FPS baseline via dt)
const baseGravity = 0.58;
let currentGravity = baseGravity;
const jumpForce = -8.2;
const baseScrollSpeed = 2.4;
let currentScrollSpeed = baseScrollSpeed;

const BIRD_SIZE = 28;
const TARGET_SIZE = 22;

// Game State
let gameState = 'START'; // START, PLAYING, PAUSED, GAMEOVER
let score = 0;
let bestScore = parseInt(localStorage.getItem('bluebox_mobile_bestScore'), 10) || 0;
let hasJumpedOnce = false;
let gamesPlayedSinceAd = 0;
startBestScoreEl.textContent = bestScore;

// Player Character Object
const bird = {
    x: 0,
    y: 0,
    targetX: 0,
    vy: 0,
    currentLane: 1,
    size: BIRD_SIZE,

    reset() {
        this.currentLane = 1;
        this.x = getLaneX(1) - BIRD_SIZE / 2;
        this.targetX = this.x;
        this.y = height * 0.6;
        this.vy = 0;
    },

    realign() {
        this.targetX = getLaneX(this.currentLane) - this.size / 2;
        this.x = this.targetX;
        if (this.y > height - this.size) {
            this.y = height * 0.6;
        }
    },

    update(dtScale) {
        this.vy += currentGravity * dtScale;
        this.y += this.vy * dtScale;
        // Ceiling soft clamp so player never vanishes above screen
        if (this.y < 16) {
            this.y = 16;
            if (this.vy < 0) this.vy = 0;
        }
        const lerpFactor = 1 - Math.pow(1 - 0.28, dtScale);
        this.x += (this.targetX - this.x) * lerpFactor;
    },

    draw() {
        ctx.save();
        ctx.shadowColor = 'rgba(59, 130, 246, 0.6)';
        ctx.shadowBlur = 12;

        ctx.fillStyle = '#3b82f6';
        ctx.beginPath();
        ctx.roundRect(this.x, this.y, this.size, this.size, 6);
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.roundRect(this.x + this.size - 10, this.y + 6, 6, 6, 2);
        ctx.fill();
        ctx.restore();
    },

    jump(laneIndex) {
        this.vy = jumpForce;
        this.currentLane = laneIndex;
        this.targetX = getLaneX(laneIndex) - this.size / 2;
        AudioFX.playJump();
    }
};

// Targets & Hazards Manager
let targets = [];
let particles = [];

class TargetBox {
    constructor(lane, y, isRed = false) {
        this.lane = lane;
        this.x = getLaneX(lane) - TARGET_SIZE / 2;
        this.y = y;
        this.size = TARGET_SIZE;
        this.eaten = false;
        this.isRed = isRed;
        this.isMoving = (score >= 10 && !isRed && Math.random() > 0.45);
        this.moveDir = Math.random() > 0.5 ? 1 : -1;
        this.moveSpeed = 1.2;
    }

    realign() {
        if (!this.isMoving) {
            this.x = getLaneX(this.lane) - this.size / 2;
        }
    }

    update(scrollDelta, dtScale) {
        this.y += scrollDelta;

        if (this.isMoving) {
            this.x += this.moveSpeed * this.moveDir * dtScale;
            const leftBound = getLaneX(0) - TARGET_SIZE / 2;
            const rightBound = getLaneX(2) - TARGET_SIZE / 2;
            if (this.x <= leftBound) {
                this.x = leftBound;
                this.moveDir = 1;
            } else if (this.x >= rightBound) {
                this.x = rightBound;
                this.moveDir = -1;
            }
        }
    }

    draw() {
        if (this.eaten) return;
        ctx.save();

        if (this.isRed) {
            ctx.shadowColor = 'rgba(244, 63, 94, 0.8)';
            ctx.shadowBlur = 10;
            ctx.fillStyle = '#f43f5e';
        } else {
            ctx.shadowColor = 'rgba(255, 255, 255, 0.8)';
            ctx.shadowBlur = 10;
            ctx.fillStyle = '#ffffff';
        }

        ctx.beginPath();
        ctx.roundRect(this.x, this.y, this.size, this.size, 4);
        ctx.fill();
        ctx.restore();
    }
}

function resizeCanvas() {
    width = container.clientWidth;
    height = container.clientHeight;
    canvas.width = width;
    canvas.height = height;

    bird.realign();
    targets.forEach(t => t.realign());
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function createEatParticles(x, y) {
    for (let i = 0; i < 8; i++) {
        particles.push({
            x: x + TARGET_SIZE / 2,
            y: y + TARGET_SIZE / 2,
            vx: (Math.random() - 0.5) * 6,
            vy: (Math.random() - 0.5) * 6,
            size: Math.random() * 4 + 2,
            alpha: 1
        });
    }
}

function spawnTargets() {
    const levelMult = Math.floor(score / 5);
    const minGap = Math.max(135, 175 - levelMult * 6);
    const maxGap = Math.max(175, 225 - levelMult * 8);

    let highestY = targets.length > 0 ? Math.min(...targets.map(t => t.y)) : height;
    let lastWasRed = targets.length > 0 ? targets[targets.length - 1].isRed : false;

    while (highestY > -height) {
        const gap = Math.random() * (maxGap - minGap) + minGap;
        const newY = highestY - gap;
        const randomLane = Math.floor(Math.random() * 3);

        // Prevent consecutive red boxes so patterns stay fair
        const spawnRed = (!lastWasRed && score >= 15 && Math.random() < 0.25);
        targets.push(new TargetBox(randomLane, newY, spawnRed));

        lastWasRed = spawnRed;
        highestY = newY;
    }
}

// Draw Grid Lines
let bgOffset = 0;
function drawBackground(scrollDelta) {
    bgOffset = (bgOffset + scrollDelta) % 40;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.lineWidth = 1;

    const laneW = width / 3;
    ctx.beginPath();
    ctx.moveTo(laneW, 0); ctx.lineTo(laneW, height);
    ctx.moveTo(laneW * 2, 0); ctx.lineTo(laneW * 2, height);
    ctx.stroke();

    for (let y = bgOffset; y < height; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
    }
    ctx.restore();
}

function startGame() {
    AudioFX.init();
    score = 0;
    currentGravity = baseGravity;
    currentScrollSpeed = baseScrollSpeed;
    targets = [];
    particles = [];
    hasJumpedOnce = false;

    bird.reset();

    let initialY = height * 0.3;
    for (let i = 0; i < 4; i++) {
        const randomLane = Math.floor(Math.random() * 3);
        targets.push(new TargetBox(randomLane, initialY, false));
        initialY -= 180;
    }

    gameState = 'PLAYING';
    startScreen.classList.add('hidden');
    gameOverScreen.classList.add('hidden');
    pauseOverlay.classList.add('hidden');
    tutorialOverlay.classList.remove('hidden');

    PokiManager.gameplayStart();
}

function gameOver(reason) {
    if (gameState === 'GAMEOVER') return;
    gameState = 'GAMEOVER';
    AudioFX.playGameOver();
    PokiManager.gameplayStop();

    if (score > bestScore) {
        bestScore = score;
        localStorage.setItem('bluebox_mobile_bestScore', bestScore);
    }

    failReasonEl.textContent = reason;
    finalScoreEl.textContent = score;
    finalBestScoreEl.textContent = bestScore;

    gameOverScreen.classList.remove('hidden');
    tutorialOverlay.classList.add('hidden');
}

// Frame-rate independent Game Loop
let lastTime = performance.now();

function gameLoop(now) {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    // Clamp dt to avoid huge jumps after tab switch, normalize to 60 FPS
    const dtScale = Math.min(rawDt, 0.05) * 60;

    ctx.clearRect(0, 0, width, height);

    if (gameState === 'PLAYING') {
        const levelMult = Math.floor(score / 5);
        currentScrollSpeed = baseScrollSpeed + Math.min(levelMult * 0.42, 3.8);
        currentGravity = baseGravity + Math.min(levelMult * 0.035, 0.32);

        const scrollDelta = currentScrollSpeed * dtScale;
        drawBackground(scrollDelta);

        bird.update(dtScale);
        spawnTargets();

        for (let i = targets.length - 1; i >= 0; i--) {
            const t = targets[i];
            t.update(scrollDelta, dtScale);

            // Collision Check
            if (!t.eaten) {
                if (
                    bird.x < t.x + t.size &&
                    bird.x + bird.size > t.x &&
                    bird.y < t.y + t.size &&
                    bird.y + bird.size > t.y
                ) {
                    if (t.isRed) {
                        gameOver('Touched a dangerous Red Box!');
                        break;
                    } else {
                        t.eaten = true;
                        score++;
                        createEatParticles(t.x, t.y);
                        AudioFX.playEat();
                    }
                }
            }

            // Missed Target Check
            if (gameState === 'PLAYING' && !t.eaten && !t.isRed && t.y > bird.y + bird.size + 8) {
                gameOver('Target box passed below without being collected!');
                break;
            }

            if (t.y > height + 50) {
                targets.splice(i, 1);
            }
        }

        // Bottom Screen Fall Check
        if (gameState === 'PLAYING' && bird.y + bird.size >= height) {
            gameOver('Fell off the bottom of the screen!');
        }

        targets.forEach(t => t.draw());

        // Particles
        for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i];
            p.x += p.vx * dtScale;
            p.y += p.vy * dtScale;
            p.alpha -= 0.05 * dtScale;
            if (p.alpha <= 0) {
                particles.splice(i, 1);
            } else {
                ctx.save();
                ctx.globalAlpha = Math.max(0, p.alpha);
                ctx.fillStyle = '#fff';
                ctx.fillRect(p.x, p.y, p.size, p.size);
                ctx.restore();
            }
        }

        bird.draw();

        // Render On-Screen Live Score & Level Indicator
        ctx.save();
        ctx.font = '36px "Fredoka One", cursive, sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
        ctx.shadowBlur = 8;
        ctx.fillText(score, width / 2, 54);

        if (levelMult > 0) {
            ctx.font = '12px "Nunito", sans-serif';
            ctx.fillStyle = '#60a5fa';
            ctx.fillText(`SPEED LEVEL ${levelMult + 1}`, width / 2, 78);
        }
        ctx.restore();
    } else {
        drawBackground(0);
        targets.forEach(t => t.draw());
        bird.draw();
    }

    requestAnimationFrame(gameLoop);
}

// Unified Lane Jump Action
function triggerLaneJump(laneIndex) {
    AudioFX.init();
    if (gameState !== 'PLAYING') return;

    if (!hasJumpedOnce) {
        hasJumpedOnce = true;
        tutorialOverlay.classList.add('hidden');
    }

    bird.jump(laneIndex);
}

// Pointer Input (Handles Touch, Mouse, and Stylus)
canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (gameState !== 'PLAYING') return;

    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const zoneWidth = rect.width / 3;

    let selectedLane = 1;
    if (clickX < zoneWidth) selectedLane = 0;
    else if (clickX > zoneWidth * 2) selectedLane = 2;

    triggerLaneJump(selectedLane);
});

// Keyboard Input (Desktop Support)
window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const key = e.key.toLowerCase();

    if (gameState === 'PLAYING') {
        if (key === 'arrowleft' || key === 'a' || key === '1') {
            triggerLaneJump(0);
        } else if (key === 'arrowup' || key === 'w' || key === ' ' || key === '2') {
            triggerLaneJump(1);
        } else if (key === 'arrowright' || key === 'd' || key === '3') {
            triggerLaneJump(2);
        }
    } else if (gameState === 'START' && (key === 'enter' || key === ' ')) {
        startGame();
    } else if (gameState === 'GAMEOVER' && (key === 'enter' || key === ' ')) {
        restartBtn.click();
    }
});

// Pause when switching browser tabs
document.addEventListener('visibilitychange', () => {
    if (document.hidden && gameState === 'PLAYING') {
        gameState = 'PAUSED';
        PokiManager.gameplayStop();
        pauseOverlay.classList.remove('hidden');
    }
});

resumeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    AudioFX.init();
    lastTime = performance.now();
    gameState = 'PLAYING';
    pauseOverlay.classList.add('hidden');
    PokiManager.gameplayStart();
});

// Mute Toggle
muteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    AudioFX.init();
    const isMuted = AudioFX.toggleMute();
    muteBtn.textContent = isMuted ? '🔇' : '🔊';
});

// Menu Buttons
startBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    startGame();
});

howToBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    tutorialModal.classList.remove('hidden');
});

closeTutorialBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    tutorialModal.classList.add('hidden');
});

restartBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    gamesPlayedSinceAd++;
    restartBtn.disabled = true;

    // Trigger Poki commercial break every 2 runs (or adjust to 1 if preferred)
    if (gamesPlayedSinceAd % 2 === 0) {
        PokiManager.commercialBreak(() => {
            restartBtn.disabled = false;
            startGame();
        });
    } else {
        restartBtn.disabled = false;
        startGame();
    }
});

// Initialize Poki SDK & Start Engine
PokiManager.init();
requestAnimationFrame(gameLoop);