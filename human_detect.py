from ultralytics import YOLO
import cv2
import torch
# cam=0
#dristi
# cam="http://192.168.0.181:4747/video"
#souptik
cam="http://192.168.0.181:4747/video"
# model = YOLO('yolov11s.pt') 
print(f"CUDA available: {torch.cuda.is_available()}")
model = YOLO('yolo11s.pt')
if torch.cuda.is_available():
    model.to('cuda') 

CONF_THRESHOLD = 0.2
CLASS_FILTER = [0]

def analyze_and_track(frame):
    results = model.track(
        frame,
        persist=True,       
        conf=CONF_THRESHOLD,
        classes=CLASS_FILTER,
        tracker="bytetrack.yaml",
        device='cuda' if torch.cuda.is_available() else 'cpu',
        # verbose=False  
    )

   
    if results[0].boxes is not None:
        for i, box in enumerate(results[0].boxes):
            conf = box.conf[0].cpu().numpy()
            x1, y1, x2, y2 = box.xyxy[0].cpu().numpy().astype(int)
            track_id = int(box.id[0]) if box.id is not None else -1

           
            label = f'ID {track_id} ({conf:.2f})'
            cv2.rectangle(frame, (x1, y1), (x2, y2), (0, 255, 0), 2)
            cv2.putText(frame, label, (x1, y1 - 10),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 0, 0), 2)
    return frame


cap = cv2.VideoCapture(cam)
print("Press 'q' to exit")

while True:
    ret, frame = cap.read()
    if not ret:
        break

    tracked_frame = analyze_and_track(frame)
    cv2.imshow("YOLOv8 Tracking", tracked_frame)

    if cv2.waitKey(1) & 0xFF == ord('q'):
        break

cap.release()
cv2.destroyAllWindows()
