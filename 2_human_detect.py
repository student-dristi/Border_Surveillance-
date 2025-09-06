from ultralytics import YOLO
import cv2
import torch
import time

# Camera configuration
cam = 0
# Uncomment for IP cameras:
# cam = "http://192.168.0.181:4747/video"  # dristi
# cam = "http://192.168.0.146:4747/video"  # souptik

# GPU Configuration
print(f"CUDA available: {torch.cuda.is_available()}")
print(f"GPU: {torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU only'}")

# Load model and ensure it's on GPU
model = YOLO('yolov8n.pt')
if torch.cuda.is_available():
    model.to('cuda')
    print("Model loaded on GPU")

# Configuration
CONF_THRESHOLD = 0.2
CLASS_FILTER = [0]  # Person class only
IMGSZ = 640  # Input image size - reduce if needed for performance

# Performance tracking
frame_count = 0
start_time = time.time()

def analyze_and_track(frame):
    """
    Analyze frame and track objects using YOLO
    """
    global frame_count
    frame_count += 1
    
    # Run inference with GPU acceleration
    results = model.track(
        frame,
        persist=True,       
        conf=CONF_THRESHOLD,
        classes=CLASS_FILTER,
        tracker="bytetrack.yaml",
        device='cuda' if torch.cuda.is_available() else 'cpu',
        imgsz=IMGSZ,
        # verbose=False,
        half=True  # Use FP16 for faster inference on compatible GPUs
    )

    # Draw bounding boxes and tracking info
    if results[0].boxes is not None:
        for i, box in enumerate(results[0].boxes):
            conf = box.conf[0].cpu().numpy()
            x1, y1, x2, y2 = box.xyxy[0].cpu().numpy().astype(int)
            track_id = int(box.id[0]) if box.id is not None else -1

            # Enhanced label with confidence
            label = f'Person ID:{track_id} ({conf:.2f})'
            
            # Draw bounding box
            cv2.rectangle(frame, (x1, y1), (x2, y2), (0, 255, 0), 2)
            
            # Calculate label size for background
            (label_width, label_height), _ = cv2.getTextSize(
                label, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 2
            )
            
            # Draw label background
            cv2.rectangle(
                frame, 
                (x1, y1 - label_height - 10), 
                (x1 + label_width, y1), 
                (0, 255, 0), 
                -1
            )
            
            # Draw label text
            cv2.putText(
                frame, label, (x1, y1 - 5),
                cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 2
            )
    
    return frame

def display_fps(frame):
    """Display FPS on frame"""
    global frame_count, start_time
    
    if frame_count % 30 == 0:  # Update FPS every 30 frames
        elapsed_time = time.time() - start_time
        fps = frame_count / elapsed_time
        
        # Reset counter periodically to avoid overflow
        if frame_count > 1000:
            frame_count = 0
            start_time = time.time()
    else:
        elapsed_time = time.time() - start_time
        fps = frame_count / elapsed_time if elapsed_time > 0 else 0
    
    # Display FPS
    cv2.putText(
        frame, f'FPS: {fps:.1f}', (10, 30),
        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2
    )
    
    # Display GPU info
    if torch.cuda.is_available():
        gpu_memory = torch.cuda.memory_allocated() / 1024**3
        cv2.putText(
            frame, f'GPU Memory: {gpu_memory:.1f}GB', (10, 60),
            cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 0), 2
        )
    
    return frame

def main():
    """Main execution function"""
    # Initialize video capture
    cap = cv2.VideoCapture(cam)
    
    # Set camera properties for better performance
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    cap.set(cv2.CAP_PROP_FPS, 30)
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)  # Reduce buffer to avoid lag
    
    if not cap.isOpened():
        print("Error: Could not open camera")
        return
    
    print("Starting YOLO tracking...")
    print("Controls:")
    print("  'q' - Quit")
    print("  's' - Save current frame")
    print("  'r' - Reset FPS counter")
    
    try:
        while True:
            ret, frame = cap.read()
            if not ret:
                print("Failed to grab frame")
                break
            
            # Process frame
            tracked_frame = analyze_and_track(frame)
            tracked_frame = display_fps(tracked_frame)
            
            # Display frame
            cv2.imshow("YOLOv8 GPU Tracking", tracked_frame)
            
            # Handle key presses
            key = cv2.waitKey(1) & 0xFF
            if key == ord('q'):
                break
            elif key == ord('s'):
                filename = f"tracked_frame_{int(time.time())}.jpg"
                cv2.imwrite(filename, tracked_frame)
                print(f"Frame saved as {filename}")
            elif key == ord('r'):
                global frame_count, start_time
                frame_count = 0
                start_time = time.time()
                print("FPS counter reset")
                
    except KeyboardInterrupt:
        print("\nInterrupted by user")
    
    except Exception as e:
        print(f"Error occurred: {e}")
    
    finally:
        # Cleanup
        cap.release()
        cv2.destroyAllWindows()
        
        # Clear GPU memory
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            print("GPU memory cleared")
        
        print("Application closed")

if __name__ == "__main__":
    main()