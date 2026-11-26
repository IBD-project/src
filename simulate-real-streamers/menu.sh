#!/usr/bin/bash

STACK_NAME='sim-real-traffic'
DCKR_SVC_PREFIX='opus-streamer'


MENU_OPTIONS=(
    "build-all"
    "deploy"
    "stop"
    "rm-audio-streamers"
    "provision"
    "stress-test-streamers"
    "streamer-logs"
    "<- EXIT"
)

set -e
trap 'echo -e "\nExecution aborted by user."; exit 130' SIGINT



function build_all_images() {
	docker build --load -t sim-audio-streamer:1.0 ./sim-audio-streamer
	docker build --load -t streamers-scaler:1.0 ./streamers-scaler
}


function deploy() {
    docker compose up -d
}


function purge_audio_streamers() {
    for svc in $(docker service ls | grep opus-streamer_ | awk '{print $2}') ; do
        docker service rm $svc
    done
}

function stop() {
    docker compose down -v
}


function streamer_logs() {
    STREAMER_SERVICES=$(docker service ls | awk '{print $2}' | grep '^opus-streamer_')

    FZF_CHOICE=$(printf "%s\n" "${STREAMER_SERVICES[@]}" | fzf --header "Select simulated Audio Streamer (logs):")

    docker service logs $FZF_CHOICE -f
}


function open_fzf_menu() {
    FZF_CHOICE=$(printf "%s\n" "${MENU_OPTIONS[@]}" | fzf --header "Select action:")

    case "$FZF_CHOICE" in
        "deploy")
            deploy
            ;;
        "stop")
            stop
            ;;
        "build-all")
            build_all_images
            ;;
        "rm-audio-streamers")
            purge_audio_streamers
            ;;
        "provision")
            provision
            ;;
        "streamer-logs")
            streamer_logs
            ;;
        "stress-test-streamers")
            stress_test_streamers
            ;;
        "<- EXIT"|"")
            return 0
            ;;
        *)
            echo "Invalid option: $CHOICE"
            ;;
    esac
}


case "$1" in
    "deploy")
        deploy
        ;;
    "stop")
        stop
        ;;
    "build-all")
        build_all_images
        ;;
    "rm-audio-streamers")
        purge_audio_streamers
        ;;
    "provision")
        provision
        ;;
    "streamer-logs")
        streamer_logs
        ;;
    "stress-test-streamers")
        stress_test_streamers
        ;;
    *)
        open_fzf_menu
        ;;
esac
