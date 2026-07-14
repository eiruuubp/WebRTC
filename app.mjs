import express from "express"
import { Server } from "socket.io"
import { createServer } from "http"
import path from "path"
import { fileURLToPath } from "url"

const app = express()
const server = createServer(app)
const io = new Server(server)

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

app.use(express.static(path.join(__dirname, "public")))

const users = {}

io.on("connection", (socket) => {
    console.log("사용자가 연결되었음:", socket.id)

    socket.on("join", ({ nickname, channel }) => {
        socket.nickname = nickname
        socket.channel = channel
        users[socket.id] = { nickname, channel, id: socket.id }
        socket.join(channel)
        
        socket.emit("welcome", { myId: socket.id })
        socket.to(channel).emit("user_joined", { socketId: socket.id, nickname })

        const msg = { user: "system", text: `${nickname}님이 입장했습니다.`}
        io.to(channel).emit("message", msg)
    })

    // Offer
    socket.on("offer", ({ offer, to }) => {
        io.to(to).emit("offer", { offer, from: socket.id })
    })

    // Answer
    socket.on("answer", ({ answer, to }) => {
        io.to(to).emit("answer", { answer, from: socket.id })
    })

    // ICE Candidate
    socket.on("ice-candidate", ({ candidate, to }) => {
        io.to(to).emit("ice-candidate", { candidate, from: socket.id })
    })

    // 채팅
    socket.on("chat", ({ text, to }) => {
        const sender = users[socket.id]
        if(!sender) return
        const payload = { user: sender.nickname, text }
        if(to){
            const receiverSocket = Object.entries(users).find(([id, u]) => u.nickname === to)?.[0]
            if(receiverSocket) {
                io.to(receiverSocket).emit("whisper", payload)
                socket.emit("whisper", payload)
            }
        }else{
            io.to(sender.channel).emit("message", payload)
        }
    })

    socket.on("disconnect", () => {
        const user = users[socket.id]
        if(user){
            const msg = { user: "system", text: `${user.nickname}님이 퇴장했습니다`}
            io.to(user.channel).emit("message", msg)

            socket.to(user.channel).emit("user_left", { socketId: socket.id })
            delete users[socket.id]
        }
    })
})

server.listen(3000, () => {
    console.log("서버 실행 중...")
})