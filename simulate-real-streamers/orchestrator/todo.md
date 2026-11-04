with enums, the following error is thrown

```sh
curl -X 'POST' \
  'http://localhost:8000/devices' \
  -H 'accept: application/json' \
  -H 'Content-Type: application/json' \
  -d '{
  "audio_config": {
    "chunk_seconds": 0,
    "num_channels": 1,
    "s3_audio_key": "string",
    "sample_rate": 12
  },
  "device_id": "3fa85f64-5717-4562-b3fc-2c963f66afa6"
}'
```

```
Failed to deserialize the JSON body into the target type: audio_config.sample_rate: invalid value: 12, expected one of: 8000, 12000, 16000, 24000, 48000 at line 7 column 3
```



don't use enums anymore in the Payload.
use explicit tpyes (e.g. u8/u32) and validate the values, throwing BAD_REQUEST instead.
