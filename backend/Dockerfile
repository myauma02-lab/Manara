FROM node:24-bookworm

WORKDIR /app

COPY package*.json ./
COPY prisma ./prisma/

RUN apt-get update && \
    apt-get install -y openssl && \
    rm -rf /var/lib/apt/lists/*

RUN npm install

COPY . .

RUN npm run build

EXPOSE 5000

CMD ["npm","start"]
