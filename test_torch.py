import torch
if torch.cuda.is_available():
    print("NVIDIA GPU detected!")
    print(f"Number of CUDA devices: {torch.cuda.device_count()}")
    print(f"CUDA device name: {torch.cuda.get_device_name(0)}")
else:
    print("No NVIDIA GPU detected or CUDA not configured.")

# from numba import jit, cuda
# import numpy as np
# # to measure exec time
# from timeit import default_timer as timer   

# # normal function to run on cpu
# def func(a):                                
#     for i in range(10000000):
#         a[i]+= 1      

# # function optimized to run on gpu 
# @jit(target_backend='cuda')                         
# def func2(a):
#     for i in range(10000000):
#         a[i]+= 1
# if __name__=="__main__":
#     n = 10000000                            
#     a = np.ones(n, dtype = np.float64)
    
#     start = timer()
#     func(a)
#     print("without GPU:", timer()-start)    
    
#     start = timer()
#     func2(a)
#     print("with GPU:", timer()-start)


# import torch
# print(f"CUDA available: {torch.cuda.is_available()}")
# print(f"GPU count: {torch.cuda.device_count()}")
# print(f"Current GPU: {torch.cuda.get_device_name(0)}")

# # Simple GPU computation
# x = torch.randn(1000, 1000).cuda()
# y = torch.randn(1000, 1000).cuda()
# z = torch.mm(x, y)
# print("GPU computation successful!")