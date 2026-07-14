import { PoseLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.0/vision_bundle.js"

const socket = io()

const nickname = localStorage.getItem("nickname") || "익명"
let currentChannel = localStorage.getItem("channel") || "main"

const videoElement = document.getElementById('localVideo')
const statusSpan = document.getElementById('movement-status')

let myId = null
let localStream = null
const peers = {}
const configuration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }

let poseLandmarker
let lastVideoTime = -1
let previousShoulderPos = null
let noMovementTimeout = null
const INACTIVITY_LIMIT = 7000
const MOVEMENT_THRESHOLD = 0.03

async function initProject() {
    try {
        localStream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: true })

        videoElement.onplay = () => {
            console.log("video play 실행")
            predictLoop()
            resetTimer()
        }

        videoElement.srcObject = localStream

        socket.emit("join", { nickname, channel: currentChannel })

        const vision = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.0/wasm")
        poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "./pose_landmarker_heavy.task",
                delegate: "GPU"
            },
            runningMode: "VIDEO",
            numPoses: 1
        })

    } catch (err) {
        console.error("카메라 장치 초기화 실패:", err)
    }
}

let warningElement = null

function predictLoop() {
    console.log("loop 실행")

    if (!poseLandmarker) {
        requestAnimationFrame(predictLoop)
        return
    }

    if (videoElement.paused || videoElement.ended) {
        requestAnimationFrame(predictLoop)
        return
    }

    if (!warningElement) {
        warningElement = document.getElementById("inactivity-warning")
    }

    if (videoElement.currentTime !== lastVideoTime) {
        lastVideoTime = videoElement.currentTime
        const startTimeMs = performance.now()
        const results = poseLandmarker.detectForVideo(videoElement, startTimeMs)

        if (results.landmarks && results.landmarks.length > 0) {
            const currentPose = results.landmarks[0]

            const leftShoulder = currentPose[11]
            const rightShoulder = currentPose[12]

            if (leftShoulder && rightShoulder) {
                const currentCenterX = (leftShoulder.x + rightShoulder.x) / 2
                const currentCenterY = (leftShoulder.y + rightShoulder.y) / 2

                if (previousShoulderPos) {
                    const distance = Math.sqrt(
                        Math.pow(currentCenterX - previousShoulderPos.x, 2) +
                        Math.pow(currentCenterY - previousShoulderPos.y, 2)
                    )

                    if (distance > MOVEMENT_THRESHOLD) {
                        if (warningElement) {
                            warningElement.style.display = "none"
                        }
                        resetTimer()
                    }
                }

                previousShoulderPos = { x: currentCenterX, y: currentCenterY }
            }
        }
    }
    requestAnimationFrame(predictLoop)
}

function resetTimer() {
    clearTimeout(noMovementTimeout) 
    
    noMovementTimeout = setTimeout(() => {
        triggerInactivityAlert()
    }, INACTIVITY_LIMIT)
}

function triggerInactivityAlert() {
    if (!warningElement) {
        warningElement = document.getElementById("inactivity-warning")
    }
    
    if (warningElement) {
        warningElement.style.display = "block" 
    }
}

// WebRTC

socket.on("welcome", ({ myId: id }) => { myId = id; })

socket.on("user_joined", async ({ socketId, nickname: targetName }) => {
    const pc = createPeerConnection(socketId, targetName)
    peers[socketId] = pc

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    socket.emit("offer", { offer, to: socketId })
})

socket.on("offer", async ({ offer, from }) => {
    const pc = createPeerConnection(from, "상대방")
    peers[from] = pc
    await pc.setRemoteDescription(new RTCSessionDescription(offer))

    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    socket.emit("answer", { answer, to: from })
})

socket.on("answer", async ({ answer, from }) => {
    const pc = peers[from]
    if (pc) await pc.setRemoteDescription(new RTCSessionDescription(answer))
})

socket.on("ice-candidate", async ({ candidate, from }) => {
    const pc = peers[from]
    if (pc) await pc.addIceCandidate(new RTCIceCandidate(candidate))
})


function createPeerConnection(targetSocketId, targetName) {
    const pc = new RTCPeerConnection(configuration)

    localStream.getTracks().forEach(track => pc.addTrack(track, localStream))

    pc.onicecandidate = (e) => {
        if (e.candidate) socket.emit("ice-candidate", { candidate: e.candidate, to: targetSocketId })
    }

    pc.ontrack = (e) => {
        if (document.getElementById(`video_${targetSocketId}`)) return

        const videoArea = document.getElementById("videoArea")

        const box = document.createElement("div")
        box.className = "video-box" 
        box.id = `box_${targetSocketId}`

        const remoteVideo = document.createElement("video")
        remoteVideo.id = `video_${targetSocketId}`
        remoteVideo.srcObject = e.streams[0]
        remoteVideo.autoplay = true
        remoteVideo.playsInline = true

        remoteVideo.style.width = "100%"
        remoteVideo.style.height = "100%"
        remoteVideo.style.objectFit = "contain"

        const label = document.createElement("div")
        label.className = "video-label" 
        label.innerText = targetName

        box.appendChild(remoteVideo)
        box.appendChild(label)

        if (videoArea) {
            videoArea.appendChild(box)
        } else {
            document.body.appendChild(box) 
        }
    }

    return pc
}

socket.on("user_left", ({ socketId }) => {
    const targetBox = document.getElementById(`box_${socketId}`)
    if (targetBox) targetBox.remove()
    if (peers[socketId]) {
        peers[socketId].close()
        delete peers[socketId]
    }
})


const messageInput = document.getElementById("message")
const messagesContainer = document.getElementById("messages")
const sendBtn = document.getElementById("send")

if (messageInput && messagesContainer && sendBtn) {
    messageInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendTextMessage(); })
    sendBtn.onclick = sendTextMessage
}

function sendTextMessage() {
    let text = messageInput.value.trim()
    if (!text) return
    let to = null

    if (text.startsWith("@")) {
        const spaceIndex = text.indexOf(" ")
        if (spaceIndex > 1) {
            to = text.substring(1, spaceIndex)
            text = text.substring(spaceIndex + 1)
        }
    }

    socket.emit("chat", {
        text,
        to
    })
    messageInput.value = ""
}

socket.on("message", ({ user, text }) => {
    if (!messagesContainer) return
    const div = document.createElement("div")
    div.textContent = `[${user}] ${text}`
    if (user === "system") div.className = "system-msg"
    messagesContainer.appendChild(div)
    messagesContainer.scrollTop = messagesContainer.scrollHeight
})

socket.on("whisper", ({ user, text }) => {
    if (!messagesContainer) return
    const div = document.createElement("div")
    div.textContent = `[${user}] ${text}`
    div.style.color = "pink"
    messagesContainer.appendChild(div)
    messagesContainer.scrollTop =
        messagesContainer.scrollHeight
})

initProject()