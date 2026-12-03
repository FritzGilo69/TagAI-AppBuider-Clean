# Needs You (User Actions Required)

This document tracks configuration, physical hardware steps, or accounts that only the user can perform.

## Local Machine Prerequisites (Real Mode on Windows 11)
1. **Ollama Installation**:
   - Download and install Ollama for Windows from [ollama.com](https://ollama.com).
   - Recommended initial models for 8 GB VRAM (RTX 5070 Laptop GPU):
     ```bash
     ollama pull llama3.2:3b
     ollama pull qwen2.5-coder:7b
     ```
2. **NVIDIA GPU Drivers**:
   - Install the latest GeForce Game Ready or Studio Driver for the RTX 5070 Laptop GPU to enable `nvidia-smi` query access.
3. **API Keys for Cloud Providers (Optional)**:
   - When using cloud providers (Groq, OpenRouter, Google Gemini, Mistral, Cerebras), acquire free-tier API keys from their respective developer consoles. TagAI stores these securely in the server environment without exposing them to the client.
