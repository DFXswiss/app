# The seeding step of the BitBox02 simulators (compose.yml, bitbox02-seed): main.go on the maker's library, whose
# version go.mod pins and go.sum checks. It runs on the machine's own platform, not under emulation.
FROM golang:1.26-alpine@sha256:4d2cf55d41880773be5cf6ad35fbdd53d3555d44e476a7892594482eac973bbe AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags=-s -o /bitbox02-seed .

FROM scratch
COPY --from=build /bitbox02-seed /bitbox02-seed
ENTRYPOINT ["/bitbox02-seed"]
