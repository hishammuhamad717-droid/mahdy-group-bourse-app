FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir fastapi uvicorn[standard] websockets openpyxl
COPY . .
ENV MAHDY_BOURSE_PORT=8810
ENV MAHDY_BOURSE_HOST=0.0.0.0
EXPOSE 8810
CMD ["python", "main.py", "--server-only"]
